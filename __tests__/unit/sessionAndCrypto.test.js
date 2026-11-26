import crypto from 'crypto';
import { sha256Hex, generateUUID } from '../../src/utils/crypto';
import {
  getOrCreateInstallationId,
  setSecureItem,
  getSecureItem,
  deleteSecureItem,
  __resetDeviceStorageForTests,
} from '../../src/services/deviceStorage';
import { generarFirmaIntegridadWompi } from '../../src/services/walletService';

describe('Fase 1A — Criptografía, Almacenamiento Seguro y Limpieza de Secretos', () => {
  beforeEach(() => {
    __resetDeviceStorageForTests();
  });

  test('sha256Hex coincide exactamente con crypto.createHash("sha256") de Node.js', () => {
    const samples = ['', 'BeautyFlash2026!', 'clave-con-ñ-y-tildes-áéíóú', '123456'];
    for (const s of samples) {
      const expected = crypto.createHash('sha256').update(s, 'utf8').digest('hex');
      expect(sha256Hex(s)).toBe(expected);
    }
  });

  test('generateUUID genera identificadores v4 únicos', () => {
    const a = generateUUID();
    const b = generateUUID();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  test('getOrCreateInstallationId persiste un UUID único por instalación (no basado en resolución)', async () => {
    const id1 = await getOrCreateInstallationId();
    const id2 = await getOrCreateInstallationId();
    expect(id1).toMatch(/^bf-inst-/);
    expect(id1).toBe(id2);

    __resetDeviceStorageForTests();
    const idNuevaInstalacion = await getOrCreateInstallationId();
    expect(idNuevaInstalacion).not.toBe(id1);
  });

  test('deviceStorage guarda, recupera y elimina credenciales de sesión', async () => {
    const payload = JSON.stringify({ usuario_id: 42, token: 'tok-test', selected_mode: 'cliente' });
    await setSecureItem('beautyflash_active_session_v1', payload);
    expect(await getSecureItem('beautyflash_active_session_v1')).toBe(payload);

    await deleteSecureItem('beautyflash_active_session_v1');
    expect(await getSecureItem('beautyflash_active_session_v1')).toBeNull();
  });

  test('generarFirmaIntegridadWompi ya no usa secretos hardcodeados en frontend', () => {
    const ref = 'BF-WOMPI-123';
    const cents = 2000000;
    const leakedSecretHash = crypto
      .createHash('sha256')
      .update(`${ref}${cents}COPtest_integrity_nMaCRvNkgai1TzkWX9L0zWAZAcKOcn5Z`)
      .digest('hex');
    const result = generarFirmaIntegridadWompi(ref, cents, 'COP');
    expect(result).toHaveLength(64);
    expect(result).not.toBe(leakedSecretHash);
  });
});
