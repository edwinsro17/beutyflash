import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  Text,
  View,
  ScrollView,
  TextInput,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  obtenerSolicitudActiva,
  enviarMensajeChatServicio,
  seleccionarYSubirFotografiaDispositivo,
  sanitizarUrlImagenRemota,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import { ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function ChatScreen({ navigation, route }) {
  const rolActual =
    (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'profesional'
      : 'cliente';

  const codigoParam = route?.params?.codigo_reserva || null;
  const scrollRef = useRef(null);
  const [, setTick] = useState(0);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const refrescar = useCallback(() => setTick((t) => t + 1), []);
  useSupabaseSync(rolActual, refrescar);

  const todas = [
    ...(sessionStore.bookings || []),
    ...(sessionStore.historialCompletadas || []),
  ];
  const solicitud =
    (codigoParam
      ? todas.find((b) => String(b.codigo_reserva) === String(codigoParam))
      : null) ||
    obtenerSolicitudActiva() ||
    sessionStore.historialCompletadas[0] ||
    null;

  const mensajes = Array.isArray(solicitud?.mensajes_chat) ? solicitud.mensajes_chat : [];

  useEffect(() => {
    if (mensajes.length > 0 && scrollRef.current?.scrollToEnd) {
      scrollRef.current.scrollToEnd({ animated: true });
    }
  }, [mensajes.length]);

  const contactoNombre =
    rolActual === 'profesional'
      ? solicitud?.cliente_nombre || 'Cliente'
      : solicitud?.profesional_nombre || 'Especialista asignado';
  const contactoFoto = sanitizarUrlImagenRemota(
    rolActual === 'profesional' ? solicitud?.cliente_foto : solicitud?.profesional_foto,
    null
  );

  const puedeEnviar = Boolean(texto.trim() && solicitud && !enviando && !subiendoFoto);

  const handleEnviarImagen = async () => {
    if (!solicitud || enviando || subiendoFoto) return;
    setSubiendoFoto(true);
    setErrorMsg('');
    try {
      const up = await seleccionarYSubirFotografiaDispositivo({
        carpeta: 'chat',
        allowsEditing: false,
      });
      if (up?.urlPublica) {
        await enviarMensajeChatServicio(rolActual, texto, up.urlPublica);
        setTexto('');
        refrescar();
      }
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo subir la imagen al chat.');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const handleEnviar = async () => {
    if (!puedeEnviar) return;
    setEnviando(true);
    setErrorMsg('');
    try {
      const res = await enviarMensajeChatServicio(rolActual, texto);
      if (!res?.exito) {
        setErrorMsg('No hay una reserva activa disponible para enviar mensajes.');
        return;
      }
      setTexto('');
      refrescar();
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo enviar el mensaje. Inténtalo nuevamente.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      <View className="flex-row items-center bg-surface border-b border-hairline px-4 py-3 gap-3">
        <ScalePressable
          onPress={() => navigation.goBack()}
          className="w-9 h-9 rounded-full bg-alabaster items-center justify-center"
        >
          <Feather name="arrow-left" size={19} color={colors.textDark} />
        </ScalePressable>
        {contactoFoto ? (
          <Image source={{ uri: contactoFoto }} className="w-10 h-10 rounded-full" />
        ) : (
          <View className="w-10 h-10 rounded-full bg-alabaster border border-hairline items-center justify-center">
            <Feather name="user" size={17} color={colors.textDark} />
          </View>
        )}
        <View className="flex-1">
          <Text className="text-[15.5px] font-bold text-charcoal" numberOfLines={1}>
            {contactoNombre}
          </Text>
          {solicitud?.servicio_nombre ? (
            <Text className="text-[12px] text-stone" numberOfLines={1}>
              {solicitud.servicio_nombre}
            </Text>
          ) : null}
        </View>
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{
            paddingHorizontal: 18,
            paddingVertical: 16,
            gap: 10,
            ...(mensajes.length === 0 ? { flexGrow: 1, justifyContent: 'center' } : {}),
          }}
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => {
            if (mensajes.length > 0 && scrollRef.current?.scrollToEnd) {
              scrollRef.current.scrollToEnd({ animated: false });
            }
          }}
        >
          {mensajes.length === 0 ? (
            <EmptyStateCard
              icon="message-circle"
              title="Inicia la conversación"
              subtitle={
                solicitud
                  ? 'Coordina detalles de llegada o indicaciones del servicio por este chat.'
                  : 'Cuando tengas una reserva activa podrás chatear aquí en tiempo real.'
              }
            />
          ) : (
            mensajes.map((m, idx) => {
              const esMio = m.autor === rolActual;
              return (
                <View
                  key={m.id || idx}
                  className={`max-w-[78%] rounded-2xl px-4 py-3 ${
                    esMio
                      ? 'self-end bg-charcoal rounded-br-sm'
                      : 'self-start bg-surface border border-hairline rounded-bl-sm'
                  }`}
                >
                  {m.imagen_url ? (
                    <Image
                      source={{ uri: m.imagen_url }}
                      className="w-48 h-48 rounded-xl mb-1.5 bg-surface-muted"
                      resizeMode="cover"
                    />
                  ) : null}
                  {m.texto ? (
                    <Text
                      className={`text-[13.5px] leading-5 ${
                        esMio ? 'text-white' : 'text-charcoal'
                      }`}
                    >
                      {m.texto}
                    </Text>
                  ) : null}
                  <Text
                    className={`text-[10.5px] self-end mt-1 ${
                      esMio ? 'text-white/60' : 'text-muted'
                    }`}
                  >
                    {m.hora}
                  </Text>
                </View>
              );
            })
          )}
        </ScrollView>

        {errorMsg ? (
          <Text className="text-[12px] font-medium text-danger text-center mx-5 mb-2">
            {errorMsg}
          </Text>
        ) : null}

        <View className="flex-row items-center bg-surface border border-hairline rounded-full mx-4 mb-4 pl-2 pr-1.5 h-12 gap-1.5">
          <ScalePressable
            onPress={handleEnviarImagen}
            disabled={!solicitud || subiendoFoto || enviando}
            className="w-9 h-9 rounded-full bg-alabaster items-center justify-center"
          >
            {subiendoFoto ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Feather name="image" size={17} color={colors.textDark} />
            )}
          </ScalePressable>
          <TextInput
            className="flex-1 text-[14px] text-charcoal"
            value={texto}
            onChangeText={setTexto}
            placeholder={solicitud ? 'Escribe un mensaje...' : 'Sin reserva activa'}
            placeholderTextColor={colors.textMuted}
            editable={Boolean(solicitud) && !enviando}
            onSubmitEditing={handleEnviar}
            returnKeyType="send"
          />
          <ScalePressable
            onPress={handleEnviar}
            disabled={!puedeEnviar}
            className={`w-9 h-9 rounded-full items-center justify-center ${
              puedeEnviar ? 'bg-charcoal' : 'bg-surface-muted'
            }`}
          >
            {enviando ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Feather
                name="send"
                size={15}
                color={puedeEnviar ? '#FFFFFF' : colors.textMuted}
              />
            )}
          </ScalePressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
