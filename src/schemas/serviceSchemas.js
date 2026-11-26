/**
 * Esquemas de validación con Zod para servicios profesionales y recarga de billetera.
 */
import { z } from 'zod';

export const createServiceSchema = z.object({
  nombre: z
    .string()
    .trim()
    .min(3, 'El nombre del servicio debe tener al menos 3 caracteres.'),
  descripcion: z
    .string()
    .trim()
    .min(10, 'Describe el servicio con al menos 10 caracteres.'),
  precioCop: z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v.replace(/\D/g, '')) && v.replace(/\D/g, '').length > 0, {
      message: 'Ingresa un precio válido en COP.',
    })
    .refine((v) => Number(v.replace(/\D/g, '')) >= 10000, {
      message: 'El precio base mínimo del servicio es $10.000 COP.',
    })
    .refine((v) => Number(v.replace(/\D/g, '')) <= 10000000, {
      message: 'El precio base máximo permitido es $10.000.000 COP.',
    }),
  duracion: z
    .string()
    .trim()
    .min(2, 'Especifica la duración estimada (ej. 45 min).'),
});

export const walletRechargeAmountSchema = z.object({
  monto: z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v), {
      message: 'Ingresa un valor entero positivo en COP sin decimales.',
    })
    .refine((v) => Number(v) >= 10000, {
      message: 'El monto mínimo de recarga es $10.000 COP.',
    })
    .refine((v) => Number(v) <= 5000000, {
      message: 'El monto máximo permitido por transacción es $5.000.000 COP.',
    }),
});

export const walletRechargeSchema = walletRechargeAmountSchema;
