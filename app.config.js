/**
 * Configuración dinámica de Expo (extiende app.json).
 * Inyecta variables públicas de entorno sin hardcodear llaves en app.json.
 */
module.exports = ({ config }) => {
  const googleMapsApiKey = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();

  return {
    ...config,
    ios: {
      ...config.ios,
      config: {
        ...(config.ios?.config || {}),
        ...(googleMapsApiKey ? { googleMapsApiKey } : {}),
      },
    },
    android: {
      ...config.android,
      config: {
        ...(config.android?.config || {}),
        ...(googleMapsApiKey
          ? {
              googleMaps: {
                ...(config.android?.config?.googleMaps || {}),
                apiKey: googleMapsApiKey,
              },
            }
          : {}),
      },
    },
  };
};
