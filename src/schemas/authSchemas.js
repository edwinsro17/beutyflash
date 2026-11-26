/**
 * Esquemas de validación con Zod para Autenticación, Registros y Recuperación de Contraseña.
 */
import { z } from 'zod';

const emailField = z
  .string()
  .trim()
  .min(1, 'Ingresa tu correo electrónico.')
  .email('Ingresa un correo electrónico válido.');

const phoneField = z
  .string()
  .trim()
  .min(1, 'Ingresa tu número de teléfono.')
  .refine((val) => {
    const digits = val.replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15;
  }, 'Ingresa un número de teléfono válido (mínimo 7 dígitos).');

export const loginSchema = z.object({
  correo: emailField,
  password: z
    .string()
    .trim()
    .min(6, 'La contraseña debe tener al menos 6 caracteres.'),
});

export const clientRegisterSchema = z.object({
  nombre: z
    .string()
    .trim()
    .min(3, 'Ingresa tu nombre completo (mínimo 3 caracteres).'),
  correo: emailField,
  telefono: phoneField,
  password: z
    .string()
    .trim()
    .min(6, 'La contraseña debe tener mínimo 6 caracteres.'),
  aceptaTerminos: z.literal(true, {
    errorMap: () => ({ message: 'Debes aceptar los Términos y condiciones para continuar.' }),
  }),
});

export const specialistStep1Schema = clientRegisterSchema.extend({
  modalidad: z.enum(['ambos', 'domicilio', 'local']),
  nombreEstablecimiento: z.string().trim().optional(),
  horaApertura: z.string().trim().optional(),
  horaCierre: z.string().trim().optional(),
});

export const professionalRegisterSchema = specialistStep1Schema;

export const forgotPasswordRequestSchema = z.object({
  correo: emailField,
});

export const forgotPasswordVerifySchema = z.object({
  codigo: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine(
      (v) => v.length >= 6 && v.length <= 8,
      'Introduce el código numérico de 6 a 8 dígitos enviado a tu correo.'
    ),
});

export const forgotPasswordResetSchema = z
  .object({
    nuevaPassword: z
      .string()
      .min(8, 'La contraseña debe tener mínimo 8 caracteres.')
      .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
        message: 'Debe incluir al menos una letra y un número.',
      }),
    confirmarPassword: z.string().min(1, 'Confirma tu nueva contraseña.'),
  })
  .refine((data) => data.nuevaPassword === data.confirmarPassword, {
    path: ['confirmarPassword'],
    message: 'Las contraseñas ingresadas no coinciden.',
  });
