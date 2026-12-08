/**
 * Archivo: src/hooks/useResponsiveLayout.js
 * Sistema Responsive y Adaptable Multiplataforma (Teléfonos Compactos < 365px, Estándar y Tabletas).
 * Provee anchos fluidos, espaciado dinámico, despeje seguro para el Bottom Navbar flotante y sombras homologadas.
 */
import { useWindowDimensions, Platform, PixelRatio } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function useResponsiveLayout() {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const isSmallPhone = width < 365;
  const isCompactHeight = height < 700;
  const isTablet = width >= 768;
  const isLargeTablet = width >= 1024;
  const isIOS = Platform.OS === 'ios';
  const isAndroid = Platform.OS === 'android';

  const numColumns = isLargeTablet ? 3 : isTablet ? 2 : 1;
  const containerMaxWidth = isLargeTablet ? 1040 : isTablet ? 760 : 560;
  const horizontalPadding = isLargeTablet ? 32 : isTablet ? 24 : isSmallPhone ? 14 : 20;
  const mapHeight = isLargeTablet ? 400 : isTablet ? 340 : isSmallPhone ? 220 : 265;
  const cardWidth = isLargeTablet ? '31.8%' : isTablet ? '48.5%' : '100%';
  const modalWidth = isTablet ? Math.min(520, width * 0.86) : Math.min(390, width - 32);

  // Ancho fluido para tarjetas horizontales (carruseles) sin cortar ni desbordar
  const contentWidth = Math.min(width, containerMaxWidth) - horizontalPadding * 2;
  const promoCardWidth = isTablet
    ? Math.min(340, Math.round(contentWidth * 0.48))
    : Math.max(248, Math.min(312, Math.round(contentWidth * 0.86)));
  const promoCardSnap = promoCardWidth + 12;

  // Despeje inferior automático para que ningún contenido quede oculto bajo el Glass Bottom Navbar
  const bottomNavPadding = 104 + Math.max(insets.bottom, 12);

  const safeScale = Math.min(fontScale || 1, 1.12);
  const rf = (size) => {
    const base = isSmallPhone ? size * 0.93 : size;
    return Math.round(PixelRatio.roundToNearestPixel(base / safeScale));
  };

  const cardShadow = Platform.select({
    ios: {
      shadowColor: '#141413',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.06,
      shadowRadius: 12,
    },
    android: {
      elevation: 2,
    },
    default: {},
  });

  return {
    width,
    height,
    insets,
    isSmallPhone,
    isCompactHeight,
    isTablet,
    isLargeTablet,
    isIOS,
    isAndroid,
    numColumns,
    containerMaxWidth,
    horizontalPadding,
    contentWidth,
    promoCardWidth,
    promoCardSnap,
    bottomNavPadding,
    mapHeight,
    cardWidth,
    modalWidth,
    rf,
    cardShadow,
    contentContainerStyle: {
      width: '100%',
      maxWidth: isTablet ? containerMaxWidth : '100%',
      alignSelf: 'center',
      paddingHorizontal: horizontalPadding,
    },
    gridStyle: {
      flexDirection: isTablet ? 'row' : 'column',
      flexWrap: isTablet ? 'wrap' : 'nowrap',
      justifyContent: 'space-between',
    },
  };
}
