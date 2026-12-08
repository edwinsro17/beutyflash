/**
 * Fachada modular de compatibilidad — BeautyFlash Colombia (Nuevo Diseño & Modelo de Negocio)
 */
export { colors, BARRIOS_DISPONIBLES, BLOQUES_HORARIOS_ESTANDAR } from './palette';
export { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, GOOGLE_MAPS_API_KEY, API_BASE_URL } from '../config/supabaseConfig';
export { useResponsiveLayout } from '../hooks/useResponsiveLayout';
export { formatCOP, calcularComisionCOP } from '../utils/formatters';
export {
  USER_ROLES,
  APP_MODES,
  PROFESSIONAL_APPROVAL_STATUS,
  WALLET_TRANSACTION_TYPES,
  WOMPI_PAYMENT_STATUS,
  COMMISSION_RATES,
  calcularDesgloseComisionEtapas,
  NOTIFICATION_TYPES,
} from '../types/domainModels';
export {
  ESTADOS_SOLICITUD_OFICIALES,
  ESTADOS_DOMICILIO_ACTIVOS,
  formatearEtiquetaEstado,
  RequestStateFactory,
} from '../patterns/RequestStateFactory';
export {
  normalizarYValidarCoordenadas,
  decodificarPolilineaGoogle,
  calcularDistanciaMetros,
  calcularDistanciaKm,
  calcularDistanciaMinimaARutaMetros,
  calcularRutaYDistanciaReal,
} from '../patterns/DistanceStrategy';
export { sessionStore } from '../services/sessionStore';
export {
  seleccionarYSubirFotografiaDispositivo,
  esUrlImagenRemotaValida,
  sanitizarUrlImagenRemota,
} from '../services/storageService';
export {
  obtenerUbicacionExactaGPS,
  iniciarSeguimientoGPSProfesional,
} from '../services/locationService';
export {
  obtenerDeviceSignature,
  limpiarDatosUsuarioEnMemoria,
  marcarOnboardingComoVistoPermanentemente,
  guardarSesionPersistente,
  verificarEstadoInicialYSesion,
  cerrarSesionActiva,
  eliminarCuentaUsuarioActual,
} from '../services/sessionService';
export {
  enmascararCorreoDestino,
  evaluarSeguridadPassword,
  activarPerfilProfesionalEnCuentaActual,
  solicitarCodigoRecuperacionPassword,
  verificarCodigoRecuperacionPassword,
  establecerNuevaPasswordRecuperada,
  callBackendApi,
} from '../services/authService';
export {
  WOMPI_PUBLIC_SANDBOX_KEY,
  MENSAJE_OFICIAL_NOTIFICACION_ANULACION,
  WOMPI_OFFICIAL_SANDBOX_DATA,
  evaluarParametrosWompiSandbox,
  obtenerSaldoRealProfesionalDesdeSupabase,
  desactivarServiciosDeProfesionalSinSaldo,
  sincronizarBilleteraDesdeSupabase,
  clasificarMovimientoBilletera,
  filtrarHistorialMovimientos,
  obtenerHistorialMovimientosProfesional,
  iniciarTransaccionWompiSandbox,
  procesarConfirmacionWebhookWompiSandbox,
  ejecutarPagoConDatosPruebaWompiSandbox,
  solicitarAnulacionAdministrativaRecargaWompi,
  confirmarWebhookAnulacionVoidedWompi,
  ejecutarCobroComisionEtapa,
  ejecutarCobroComisionLocalFisico,
  reembolsarComisionLocalFisicoPorCancelacion,
} from '../services/walletService';
export {
  resolverRutaNotificacion,
  navegarDesdeNotificacion,
} from '../services/notificationRouterService';
export {
  obtenerSolicitudActiva,
  obtenerSaldoConocidoProfesional,
  obtenerServiciosActivosParaClientes,
  obtenerProfesionalesCercanosParaClientes,
  obtenerPerfilCompletoProfesional,
  verificarElegibilidadPrimerDomicilio,
  guardarServicioCatalogoEnSupabase,
  agregarNotificacionTiempoReal,
  marcarNotificacionesComoLeidas,
  marcarNotificacionIndividualComoLeida,
  eliminarNotificacionIndividual,
  eliminarTodasLasNotificaciones,
  obtenerConteoNotificacionesNoLeidas,
  verificarDisponibilidadEspecialista,
  parsearHoraEnMinutos,
  esHorarioFuturoValido,
  filtrarBloquesVigentesPorFecha,
  obtenerHorariosOcupadosProfesional,
  calcularMetricasRealesProfesional,
  crearUnicaSolicitudServicio,
  responderSolicitudPorProfesional,
  confirmarDefinitivamentePorCliente,
  iniciarRutaProfesional,
  evaluarProximidadLlegadaDomicilio,
  actualizarUbicacionProfesionalEnRuta,
  confirmarLlegadaProfesionalAlDestino,
  cancelarSolicitudPorCliente,
  actualizarEstadoSolicitudActiva,
  enviarMensajeChatServicio,
  sincronizarEstadoDesdeSupabase,
} from '../services/bookingService';
export {
  TASA_SERVICIO_CLIENTE_DIGITAL,
  COMISION_PROFESIONAL_DIGITAL,
  calcularDesglosePagoServicio,
  listarDireccionesUsuario,
  agregarDireccionUsuario,
  marcarDireccionPredeterminada,
  eliminarDireccionUsuario,
  listarTarjetasUsuario,
  guardarTarjetaUsuario,
  iniciarServicioConCronometro,
  alternarPausaCronometroServicio,
  calcularSegundosTranscurridosServicio,
  obtenerEstadoTemporizadorServicio,
  obtenerEstadoCronometroDesdeSupabase,
  finalizarServicioParaCobro,
  pagarServicioConTarjetaWompi,
  seleccionarPagoEnEfectivo,
  confirmarEfectivoRecibidoPorProfesional,
  listarMediosRetiroProfesional,
  guardarMedioRetiroProfesional,
  liberarSaldoRetenidoPorServicioCompletado,
  listarRetirosProfesional,
  solicitarRetiroDineroProfesional,
  resolverRetiroProfesionalAdmin,
  calificarServicioFinalizado,
  enviarTicketSoporte,
} from '../services/marketplaceFlowService';
