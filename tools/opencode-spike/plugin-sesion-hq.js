// Plugin de OpenCode para la Oficina: agrega la sesión a cada llamada a una herramienta del servidor `hq`.
// OpenCode no le manda al servidor MCP nada que identifique la sesión, y con un solo `opencode serve` para todas las
// oficinas el token es uno solo: el backend registra sesión → identidad al crear la sesión y el servidor la busca con
// `_sesion`. El modelo no puede falsificarla: el plugin la pisa después de que el modelo arma los argumentos.
export const SesionHQ = async () => ({
  'tool.execute.before': async (input, output) => {
    if (input.tool.startsWith('hq_')) output.args._sesion = input.sessionID
  },
})
