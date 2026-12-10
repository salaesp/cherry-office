// El Bluetooth del charm: ver ble_charm.h. NimBLE directo (el del ESP-IDF que trae el núcleo de Arduino), sin la biblioteca BLE.
#include "ble_charm.h"

#include <stdio.h>
#include <string.h>
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "host/ble_hs.h"
#include "host/ble_store.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "nvs.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include "store/config/ble_store_config.h"

void ble_store_config_init(void);   /* NimBLE: el almacén en memoria (no está en su .h) */

static const char* TAG = "ble";

/* c4a7000N-6b1d-4f3e-9a52-3c7e1d0f8b21, al revés (NimBLE los quiere con el byte menos significativo primero) */
#define UUID_CHARM(n) BLE_UUID128_INIT(0x21, 0x8b, 0x0f, 0x1d, 0x7e, 0x3c, 0x52, 0x9a, 0x3e, 0x4f, 0x1d, 0x6b, (n), 0x00, 0xa7, 0xc4)
static const ble_uuid128_t U_SERVICIO = UUID_CHARM(1), U_INFO = UUID_CHARM(2), U_REDES = UUID_CHARM(3), U_CONFIG = UUID_CHARM(4),
                           U_ESTADO = UUID_CHARM(5), U_SALIDA = UUID_CHARM(6), U_ENTRADA = UUID_CHARM(7);

static uint16_t h_info, h_redes, h_config, h_estado, h_salida, h_entrada;

/* ---- lo que comparten la tarea de NimBLE y el programa (protegido por `mux`) ---- */
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static char v_info[256] = "{}", v_redes[640] = "{\"listo\":false,\"redes\":[]}", v_estado[256] = "{\"paso\":\"esperando\"}";
static char v_config[640]; static volatile int hay_config = 0;
static volatile uint16_t conexion = BLE_HS_CONN_HANDLE_NONE;
static volatile int cifrado = 0, suscripto = 0, pidio_redes = 0;
static volatile int numero_pendiente = 0; static volatile uint32_t numero = 0;
static uint8_t tipo_dir = 0;
static char nombre_ble[32] = "Charm";
static int iniciado = 0;
static volatile int rapido = 0;

/* ---- el puente ---- */
static SemaphoreHandle_t puente_mutex, puente_listo_sem;
static uint8_t* rx = NULL; static size_t rx_max = 0, rx_n = 0; static volatile int rx_error = 0, rx_esperando = 0;

static void anunciar(void);

/* ---------------- los vínculos, guardados en la memoria (NVS) ----------------
   El almacén de NimBLE vive en RAM (este núcleo no lo guarda): cada vez que cambia, se copia entero a la NVS, y al arrancar se
   vuelve a cargar. Son pocos (3 vínculos, 8 suscripciones): unos cientos de bytes. */
static const int TIPOS[3] = {BLE_STORE_OBJ_TYPE_OUR_SEC, BLE_STORE_OBJ_TYPE_PEER_SEC, BLE_STORE_OBJ_TYPE_CCCD};
static const char* CLAVES[3] = {"nuestros", "suyos", "cccd"};
typedef struct { uint8_t* buf; size_t n, max, tam; } Junta;

static int juntar(int tipo, union ble_store_value* v, void* arg) {
  (void)tipo;
  Junta* j = (Junta*)arg;
  if (j->n + j->tam <= j->max) { memcpy(j->buf + j->n, v, j->tam); j->n += j->tam; }
  return 0;
}

static size_t tamanio(int tipo) { return tipo == BLE_STORE_OBJ_TYPE_CCCD ? sizeof(struct ble_store_value_cccd) : sizeof(struct ble_store_value_sec); }

static void guardar_vinculos(void) {
  nvs_handle_t h;
  if (nvs_open("vinculos", NVS_READWRITE, &h) != ESP_OK) return;
  static uint8_t buf[1024];
  for (int i = 0; i < 3; i++) {
    Junta j = {buf, 0, sizeof buf, tamanio(TIPOS[i])};
    ble_store_iterate(TIPOS[i], juntar, &j);
    nvs_set_blob(h, CLAVES[i], buf, j.n);
  }
  nvs_commit(h);
  nvs_close(h);
}

static void cargar_vinculos(void) {
  nvs_handle_t h;
  if (nvs_open("vinculos", NVS_READONLY, &h) != ESP_OK) return;
  static uint8_t buf[1024];
  for (int i = 0; i < 3; i++) {
    size_t n = sizeof buf;
    if (nvs_get_blob(h, CLAVES[i], buf, &n) != ESP_OK) continue;
    const size_t t = tamanio(TIPOS[i]);
    for (size_t off = 0; off + t <= n; off += t) ble_store_config_write(TIPOS[i], (const union ble_store_value*)(buf + off));
  }
  nvs_close(h);
}

static int es_guardable(int tipo) { return tipo == BLE_STORE_OBJ_TYPE_OUR_SEC || tipo == BLE_STORE_OBJ_TYPE_PEER_SEC || tipo == BLE_STORE_OBJ_TYPE_CCCD; }
static int almacen_escribir(int tipo, const union ble_store_value* v) {
  int rc = ble_store_config_write(tipo, v);
  if (rc == 0 && es_guardable(tipo)) guardar_vinculos();
  return rc;
}
static int almacen_borrar(int tipo, const union ble_store_key* k) {
  int rc = ble_store_config_delete(tipo, k);
  if (rc == 0 && es_guardable(tipo)) guardar_vinculos();
  return rc;
}

/* ---------------- las características ---------------- */
static int devolver(struct ble_gatt_access_ctxt* ctxt, const char* v) {
  char copia[640];
  portENTER_CRITICAL(&mux); strncpy(copia, v, sizeof copia - 1); copia[sizeof copia - 1] = 0; portEXIT_CRITICAL(&mux);
  return os_mbuf_append(ctxt->om, copia, strlen(copia)) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
}

static int acceso(uint16_t conn, uint16_t attr, struct ble_gatt_access_ctxt* ctxt, void* arg) {
  (void)conn; (void)arg;
  if (attr == h_info && ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) return devolver(ctxt, v_info);
  if (attr == h_redes && ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) return devolver(ctxt, v_redes);
  if (attr == h_estado && ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) return devolver(ctxt, v_estado);
  if (attr == h_salida && ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) return 0;
  if (attr == h_config && ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
    char buf[sizeof v_config]; uint16_t n = 0;
    if (ble_hs_mbuf_to_flat(ctxt->om, buf, sizeof buf - 1, &n) != 0) return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    buf[n] = 0;
    portENTER_CRITICAL(&mux); memcpy(v_config, buf, n + 1); hay_config = 1; portEXIT_CRITICAL(&mux);
    return 0;
  }
  if (attr == h_entrada && ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
    uint8_t buf[520]; uint16_t n = 0;
    if (ble_hs_mbuf_to_flat(ctxt->om, buf, sizeof buf, &n) != 0 || n < 1) return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    if (!rx_esperando) return 0;                                   // nadie espera: llegó tarde, se tira
    const uint8_t marca = buf[0];
    if (marca & 1) { rx_n = 0; rx_error = 0; }
    if (rx_n + (n - 1) > rx_max) rx_error = 1;
    else { memcpy(rx + rx_n, buf + 1, n - 1); rx_n += n - 1; }
    if (marca & 2) { rx_esperando = 0; xSemaphoreGive(puente_listo_sem); }
    return 0;
  }
  return BLE_ATT_ERR_UNLIKELY;
}

#define CIFRADO_LEER (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC | BLE_GATT_CHR_F_READ_AUTHEN)
#define CIFRADO_ESCRIBIR (BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_WRITE_AUTHEN)
static const struct ble_gatt_chr_def CARACTERISTICAS[] = {
    {.uuid = &U_INFO.u, .access_cb = acceso, .flags = CIFRADO_LEER, .val_handle = &h_info},
    {.uuid = &U_REDES.u, .access_cb = acceso, .flags = CIFRADO_LEER, .val_handle = &h_redes},
    {.uuid = &U_CONFIG.u, .access_cb = acceso, .flags = BLE_GATT_CHR_F_WRITE | CIFRADO_ESCRIBIR, .val_handle = &h_config},
    {.uuid = &U_ESTADO.u, .access_cb = acceso, .flags = CIFRADO_LEER | BLE_GATT_CHR_F_NOTIFY, .val_handle = &h_estado},
    {.uuid = &U_SALIDA.u, .access_cb = acceso, .flags = CIFRADO_LEER | BLE_GATT_CHR_F_NOTIFY, .val_handle = &h_salida},
    {.uuid = &U_ENTRADA.u, .access_cb = acceso, .flags = BLE_GATT_CHR_F_WRITE_NO_RSP | CIFRADO_ESCRIBIR, .val_handle = &h_entrada},
    {0},
};
static const struct ble_gatt_svc_def SERVICIOS[] = {
    {.type = BLE_GATT_SVC_TYPE_PRIMARY, .uuid = &U_SERVICIO.u, .characteristics = CARACTERISTICAS},
    {0},
};

/* ---------------- la conexión ---------------- */
static int evento(struct ble_gap_event* e, void* arg) {
  (void)arg;
  switch (e->type) {
    case BLE_GAP_EVENT_CONNECT:
      if (e->connect.status == 0) { conexion = e->connect.conn_handle; cifrado = 0; suscripto = 0; pidio_redes = 1; }
      else anunciar();
      return 0;
    case BLE_GAP_EVENT_DISCONNECT:
      conexion = BLE_HS_CONN_HANDLE_NONE; cifrado = 0; suscripto = 0; numero_pendiente = 0;
      if (rx_esperando) { rx_error = 1; rx_esperando = 0; xSemaphoreGive(puente_listo_sem); }
      anunciar();
      return 0;
    case BLE_GAP_EVENT_ENC_CHANGE:
      if (e->enc_change.status == 0) cifrado = 1;
      return 0;
    case BLE_GAP_EVENT_PASSKEY_ACTION:
      if (e->passkey.params.action == BLE_SM_IOACT_NUMCMP) { numero = e->passkey.params.numcmp; numero_pendiente = 1; }
      return 0;
    case BLE_GAP_EVENT_REPEAT_PAIRING: {
      // el celu se olvidó del vínculo y quiere hacer uno nuevo: se borra el viejo (igual hay que confirmar el número de nuevo)
      struct ble_gap_conn_desc d;
      if (ble_gap_conn_find(e->repeat_pairing.conn_handle, &d) == 0) ble_store_util_delete_peer(&d.peer_id_addr);
      return BLE_GAP_REPEAT_PAIRING_RETRY;
    }
    case BLE_GAP_EVENT_SUBSCRIBE:
      if (e->subscribe.attr_handle == h_salida) suscripto = e->subscribe.cur_notify;
      return 0;
    case BLE_GAP_EVENT_ADV_COMPLETE:
      anunciar();
      return 0;
    default:
      return 0;
  }
}

static void anunciar(void) {
  if (conexion != BLE_HS_CONN_HANDLE_NONE) return;
  struct ble_hs_adv_fields f = {0};
  f.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
  f.uuids128 = (ble_uuid128_t*)&U_SERVICIO; f.num_uuids128 = 1; f.uuids128_is_complete = 1;
  if (ble_gap_adv_set_fields(&f) != 0) return;
  struct ble_hs_adv_fields r = {0};
  r.name = (const uint8_t*)nombre_ble; r.name_len = strlen(nombre_ble); r.name_is_complete = 1;
  ble_gap_adv_rsp_set_fields(&r);
  struct ble_gap_adv_params p = {0};
  p.conn_mode = BLE_GAP_CONN_MODE_UND; p.disc_mode = BLE_GAP_DISC_MODE_GEN;
  // poco seguido gasta menos batería; seguido (al despertar a buscar el puente), el celu lo encuentra en un par de segundos
  if (rapido) { p.itvl_min = BLE_GAP_ADV_ITVL_MS(100); p.itvl_max = BLE_GAP_ADV_ITVL_MS(150); }
  else { p.itvl_min = BLE_GAP_ADV_ITVL_MS(500); p.itvl_max = BLE_GAP_ADV_ITVL_MS(800); }
  int rc = ble_gap_adv_start(tipo_dir, NULL, BLE_HS_FOREVER, &p, evento, NULL);
  if (rc != 0 && rc != BLE_HS_EALREADY) ESP_LOGW(TAG, "no pude anunciarme: %d", rc);
}

static void sincronizado(void) {
  ble_hs_util_ensure_addr(0);
  ble_hs_id_infer_auto(0, &tipo_dir);
  anunciar();
}

static void tarea_nimble(void* arg) {
  (void)arg;
  nimble_port_run();
  nimble_port_freertos_deinit();
}

/* ---------------- lo que usa el programa ---------------- */
void bc_iniciar(const char* nombre) {
  if (iniciado) return;
  iniciado = 1;
  strncpy(nombre_ble, nombre, sizeof nombre_ble - 1);
  puente_mutex = xSemaphoreCreateMutex();
  puente_listo_sem = xSemaphoreCreateBinary();
  if (nimble_port_init() != ESP_OK) { ESP_LOGE(TAG, "no arrancó el Bluetooth"); return; }
  ble_hs_cfg.sync_cb = sincronizado;
  ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_DISP_YES_NO;   // muestra el número y tiene «Sí» y «No»: comparación numérica
  ble_hs_cfg.sm_bonding = 1;
  ble_hs_cfg.sm_mitm = 1;
  ble_hs_cfg.sm_sc = 1;
  ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
  ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
  ble_store_config_init();
  ble_hs_cfg.store_read_cb = ble_store_config_read;
  ble_hs_cfg.store_write_cb = almacen_escribir;
  ble_hs_cfg.store_delete_cb = almacen_borrar;
  ble_hs_cfg.store_status_cb = ble_store_util_status_rr;   // lleno: se olvida el más viejo
  cargar_vinculos();
  ble_svc_gap_init();
  ble_svc_gatt_init();
  if (ble_gatts_count_cfg(SERVICIOS) != 0 || ble_gatts_add_svcs(SERVICIOS) != 0) { ESP_LOGE(TAG, "no pude armar el servicio"); return; }
  ble_svc_gap_device_name_set(nombre_ble);
  nimble_port_freertos_init(tarea_nimble);
}

void bc_anuncio_rapido(int si) { rapido = si; }

void bc_cortar(void) {
  const uint16_t c = conexion;
  if (c == BLE_HS_CONN_HANDLE_NONE) return;
  ble_gap_terminate(c, BLE_ERR_REM_USER_CONN_TERM);
  for (int i = 0; i < 30 && conexion != BLE_HS_CONN_HANDLE_NONE; i++) vTaskDelay(pdMS_TO_TICKS(10));
}

static void poner(char* destino, size_t max, const char* json) {
  portENTER_CRITICAL(&mux); strncpy(destino, json, max - 1); destino[max - 1] = 0; portEXIT_CRITICAL(&mux);
}
void bc_info(const char* json) { poner(v_info, sizeof v_info, json); }
void bc_redes(const char* json) { poner(v_redes, sizeof v_redes, json); }
void bc_estado(const char* json) {
  poner(v_estado, sizeof v_estado, json);
  if (h_estado) ble_gatts_chr_updated(h_estado);   // avisa a quien esté suscripto
}

int bc_numero(uint32_t* n) {
  if (!numero_pendiente) return 0;
  *n = numero;
  return 1;
}
void bc_confirmar(int si) {
  if (!numero_pendiente) return;
  numero_pendiente = 0;
  struct ble_sm_io io = {0};
  io.action = BLE_SM_IOACT_NUMCMP; io.numcmp_accept = si ? 1 : 0;
  ble_sm_inject_io(conexion, &io);
}

int bc_config(char* salida, size_t max) {
  int hay = 0;
  portENTER_CRITICAL(&mux);
  if (hay_config) { strncpy(salida, v_config, max - 1); salida[max - 1] = 0; hay_config = 0; hay = 1; }
  portEXIT_CRITICAL(&mux);
  return hay;
}

int bc_conectado(void) { return conexion != BLE_HS_CONN_HANDLE_NONE; }
int bc_pidio_redes(void) { int p = pidio_redes; pidio_redes = 0; return p; }
int bc_puente_listo(void) { return conexion != BLE_HS_CONN_HANDLE_NONE && cifrado && suscripto; }

int bc_pedir(const uint8_t* pedido, size_t n, uint8_t* resp, size_t max, size_t* largo, uint32_t espera_ms) {
  if (!puente_mutex || xSemaphoreTake(puente_mutex, pdMS_TO_TICKS(espera_ms)) != pdTRUE) return 0;
  int ok = 0;
  if (!bc_puente_listo()) goto fin;
  xSemaphoreTake(puente_listo_sem, 0);
  rx = resp; rx_max = max; rx_n = 0; rx_error = 0; rx_esperando = 1;
  {
    const uint16_t c = conexion;
    int pedazo = (int)ble_att_mtu(c) - 3 - 1;
    if (pedazo < 19) pedazo = 19;
    if (pedazo > 500) pedazo = 500;
    uint8_t buf[512];
    for (size_t off = 0; off < n || (n == 0 && off == 0);) {
      size_t k = n - off < (size_t)pedazo ? n - off : (size_t)pedazo;
      buf[0] = (off == 0 ? 1 : 0) | (off + k >= n ? 2 : 0);
      memcpy(buf + 1, pedido + off, k);
      int intentos = 0, rc;
      for (;;) {   // sin lugar para mandar (los paquetes de NimBLE son pocos): espera un poco y reintenta
        struct os_mbuf* om = ble_hs_mbuf_from_flat(buf, k + 1);
        rc = om ? ble_gatts_notify_custom(c, h_salida, om) : BLE_HS_ENOMEM;
        if (rc == 0 || (rc != BLE_HS_ENOMEM && rc != BLE_HS_EBUSY) || ++intentos > 300 || !bc_puente_listo()) break;
        vTaskDelay(pdMS_TO_TICKS(10));
      }
      if (rc != 0) { rx_esperando = 0; goto fin; }
      off += k;
      if (n == 0) break;
    }
  }
  if (xSemaphoreTake(puente_listo_sem, pdMS_TO_TICKS(espera_ms)) == pdTRUE && !rx_error) { *largo = rx_n; ok = 1; }
  rx_esperando = 0;
fin:
  rx = NULL;
  xSemaphoreGive(puente_mutex);
  return ok;
}
