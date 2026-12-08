import React from 'react';
import { View, Text, Image } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { formatCOP } from '../../utils/formatters';
import { ScalePressable } from './AnimatedPrimitives';

export default function ProfessionalCard({ pro, onPress, style }) {
  if (!pro) return null;

  const nombreMostrar = pro.nombre_artistico || pro.nombre || 'Profesional';
  const especialidadesTexto =
    Array.isArray(pro.especialidades) && pro.especialidades.length > 0
      ? pro.especialidades.slice(0, 3).join(' • ')
      : 'Sin especialidad registrada';

  const tieneDistancia = pro.distancia_km !== null && Number.isFinite(Number(pro.distancia_km));
  const ubicacionSecundaria = [pro.nombre_establecimiento, pro.barrio || pro.ciudad]
    .filter(Boolean)
    .join(' • ');

  const servicios = Array.isArray(pro.servicios_ofrecidos) ? pro.servicios_ofrecidos : [];
  const modalidades = [
    pro.atiende_domicilio !== false ? 'Domicilio' : null,
    pro.atiende_salon !== false ? 'En salón' : null,
  ].filter(Boolean);

  return (
    <ScalePressable
      onPress={onPress}
      style={style}
      className="bg-surface border border-hairline rounded-2xl p-4 mb-3"
    >
      <View className="flex-row items-start">
        {pro.foto ? (
          <Image
            source={{ uri: pro.foto }}
            className="w-[62px] h-[62px] rounded-2xl bg-surface-muted border border-hairline"
          />
        ) : (
          <View className="w-[62px] h-[62px] rounded-2xl bg-alabaster border border-hairline items-center justify-center">
            <Feather name="user" size={24} color={colors.textDark} />
          </View>
        )}

        <View className="flex-1 ml-3.5 min-w-0">
          <View className="flex-row items-center justify-between gap-2">
            <Text
              className="flex-1 text-[16px] font-bold text-charcoal tracking-tight"
              numberOfLines={1}
            >
              {nombreMostrar}
            </Text>

            <View
              className={`flex-row items-center gap-1 px-2.5 py-1 rounded-full ${
                pro.disponible ? 'bg-sage-soft' : 'bg-surface-muted'
              }`}
            >
              <View
                className={`w-1.5 h-1.5 rounded-full ${
                  pro.disponible ? 'bg-sage' : 'bg-muted'
                }`}
              />
              <Text
                className={`text-[10.5px] font-bold ${
                  pro.disponible ? 'text-sage' : 'text-stone'
                }`}
              >
                {pro.disponible ? 'Disponible' : 'No disp.'}
              </Text>
            </View>
          </View>

          <Text className="text-[12.5px] font-medium text-stone mt-0.5" numberOfLines={1}>
            {especialidadesTexto}
          </Text>

          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
            {pro.tiene_calificaciones && pro.calificacion ? (
              <View className="flex-row items-center gap-1">
                <Feather name="star" size={12} color={colors.bronze} />
                <Text className="text-[12px] font-bold text-charcoal">
                  {pro.calificacion}
                </Text>
                <Text className="text-[11.5px] text-stone">({pro.total_resenas})</Text>
              </View>
            ) : (
              <Text className="text-[11.5px] text-muted">Sin valoraciones aún</Text>
            )}

            {tieneDistancia ? (
              <View className="flex-row items-center gap-1">
                <Feather name="navigation" size={11} color={colors.accent} />
                <Text className="text-[12px] font-semibold text-sage">
                  {Number(pro.distancia_km) < 1
                    ? `${Math.max(100, Math.round(Number(pro.distancia_km) * 1000))} m`
                    : `${Number(pro.distancia_km).toFixed(1)} km`}
                </Text>
              </View>
            ) : ubicacionSecundaria ? (
              <View className="flex-row items-center gap-1 flex-shrink">
                <Feather name="map-pin" size={11} color={colors.textMuted} />
                <Text className="text-[11.5px] text-stone" numberOfLines={1}>
                  {ubicacionSecundaria}
                </Text>
              </View>
            ) : null}

            {modalidades.length > 0 ? (
              <Text className="text-[11px] font-semibold text-stone">
                {modalidades.join(' / ')}
              </Text>
            ) : null}
          </View>
        </View>
      </View>

      {/* Servicios reales ofrecidos */}
      <View className="mt-3 pt-3 border-t border-hairline flex-row items-center justify-between gap-2">
        <View className="flex-1 flex-row flex-wrap gap-1.5">
          {servicios.length > 0 ? (
            <>
              {servicios.slice(0, 2).map((srv) => (
                <View
                  key={srv.id}
                  className="bg-alabaster border border-hairline px-2.5 py-1 rounded-lg max-w-full"
                >
                  <Text className="text-[11.5px] text-charcoal font-medium" numberOfLines={1}>
                    {srv.title} • {formatCOP(srv.priceCop)}
                  </Text>
                </View>
              ))}
              {servicios.length > 2 ? (
                <View className="bg-bronze-soft px-2 py-1 rounded-lg justify-center">
                  <Text className="text-[11px] font-bold text-bronze">
                    +{servicios.length - 2} más
                  </Text>
                </View>
              ) : null}
            </>
          ) : (
            <Text className="text-[11.5px] text-muted">
              Consulta su perfil para ver disponibilidad
            </Text>
          )}
        </View>

        <View className="bg-charcoal px-3 py-1.5 rounded-full flex-row items-center gap-1">
          <Text className="text-[11.5px] font-semibold text-white">Ver perfil</Text>
          <Feather name="chevron-right" size={12} color="#FFFFFF" />
        </View>
      </View>
    </ScalePressable>
  );
}
