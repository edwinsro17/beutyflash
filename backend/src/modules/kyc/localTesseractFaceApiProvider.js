/**
 * Archivo: backend/src/modules/kyc/localTesseractFaceApiProvider.js
 * Proveedor KYC 100% gratuito y local en Node.js:
 * - OCR real en español (`spa`) mediante `tesseract.js` + preprocesamiento `sharp`.
 * - Detección facial, puntos de referencia (68 landmarks) y comparación biométrica real
 *   de descriptores 128D mediante `@vladmandic/face-api` (SSD MobileNet v1 + FaceLandmark68 + FaceRecognitionNet)
 *   cargados desde `backend/models/`.
 * - NUNCA simula resultados ni loguea texto OCR, números de cédula ni imágenes.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { KycProviderInterface } = require('./kycProvider.interface');

const MODELS_DIR = path.resolve(__dirname, '../../../models');
const REQUIRED_MODEL_MANIFESTS = [
  'ssd_mobilenetv1_model-weights_manifest.json',
  'face_landmark_68_model-weights_manifest.json',
  'face_recognition_model-weights_manifest.json',
];

let faceapiInstance = null;
let tfInstance = null;
let modelsInitPromise = null;
let tesseractWorkerPromise = null;
let tesseractSerialChain = Promise.resolve();

async function ensureFaceApiReady() {
  if (modelsInitPromise) return modelsInitPromise;

  modelsInitPromise = (async () => {
    const tf = require('@tensorflow/tfjs');
    try {
      const wasm = require('@tensorflow/tfjs-backend-wasm');
      const wasmPkgDir = path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/package.json'));
      if (typeof wasm.setWasmPaths === 'function') {
        wasm.setWasmPaths(path.join(wasmPkgDir, 'dist') + path.sep);
      }
      await tf.setBackend('wasm');
      await tf.ready();
    } catch (_wasmErr) {
      await tf.setBackend('cpu');
      await tf.ready();
    }

    const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
    await faceapi.nets.ssdMobilenetv1.loadFromDisk(MODELS_DIR);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(MODELS_DIR);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(MODELS_DIR);

    tfInstance = tf;
    faceapiInstance = faceapi;
    return { tf, faceapi };
  })().catch((err) => {
    modelsInitPromise = null;
    throw err;
  });

  return modelsInitPromise;
}

async function getTesseractWorker() {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = (async () => {
      const { createWorker } = require('tesseract.js');
      // logger silenciado: prohibido imprimir datos sensibles de documentos en consola
      const worker = await createWorker('spa', 1, {
        cachePath: MODELS_DIR,
        logger: () => {},
      });
      return worker;
    })().catch((err) => {
      tesseractWorkerPromise = null;
      throw err;
    });
  }
  return tesseractWorkerPromise;
}

async function computeImageQualityMetrics(imageBuffer) {
  const normalized = await sharp(imageBuffer)
    .rotate()
    .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
    .grayscale()
    .toBuffer();

  const stats = await sharp(normalized).stats();
  const meanLuma = Number(stats?.channels?.[0]?.mean ?? 0);
  const brightness = Math.min(100, Math.max(0, Number(((meanLuma / 255) * 100).toFixed(2))));

  // Varianza de respuesta Laplaciana para medir nitidez real (detecta fotos borrosas)
  const edgeStats = await sharp(normalized)
    .convolve({
      width: 3,
      height: 3,
      kernel: [0, -1, 0, -1, 4, -1, 0, -1, 0],
    })
    .stats();
  const edgeStd = Number(edgeStats?.channels?.[0]?.stdev ?? 0);
  const sharpness = Math.min(100, Math.max(0, Number(((edgeStd / 35) * 100).toFixed(2))));

  return { brightness, sharpness };
}

async function imageBufferToRgbTensor(tf, imageBuffer, maxDim = 960, { grayscaleNormalize = false } = {}) {
  let pipeline = sharp(imageBuffer)
    .rotate()
    .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true });

  if (grayscaleNormalize) {
    pipeline = pipeline.grayscale().normalize();
  }

  const { data, info } = await pipeline
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = info.width * info.height;
  const int32Data = new Int32Array(pixelCount * 3);

  if (info.channels === 1) {
    for (let i = 0; i < pixelCount; i += 1) {
      const v = data[i];
      const base = i * 3;
      int32Data[base] = v;
      int32Data[base + 1] = v;
      int32Data[base + 2] = v;
    }
  } else {
    const ch = info.channels || 3;
    for (let i = 0; i < pixelCount; i += 1) {
      const srcBase = i * ch;
      const dstBase = i * 3;
      int32Data[dstBase] = data[srcBase];
      int32Data[dstBase + 1] = data[srcBase + 1];
      int32Data[dstBase + 2] = data[srcBase + 2];
    }
  }

  return tf.tensor3d(int32Data, [info.height, info.width, 3], 'int32');
}

function evaluatePoseFromLandmarks(landmarks) {
  if (!landmarks || typeof landmarks.getLeftEye !== 'function') return true;
  try {
    const leftEye = landmarks.getLeftEye();
    const rightEye = landmarks.getRightEye();
    const nose = landmarks.getNose();
    if (!leftEye?.length || !rightEye?.length || !nose?.length) return true;

    const avg = (pts) => ({
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
    });
    const l = avg(leftEye);
    const r = avg(rightEye);
    const n = nose[Math.floor(nose.length / 2)];
    const eyeDist = Math.hypot(r.x - l.x, r.y - l.y);
    if (eyeDist < 12) return false;

    const rollRatio = Math.abs(r.y - l.y) / eyeDist;
    const eyeMidX = (l.x + r.x) / 2;
    const yawRatio = Math.abs(n.x - eyeMidX) / eyeDist;

    return rollRatio <= 0.35 && yawRatio <= 0.45;
  } catch (_e) {
    return true;
  }
}

/**
 * Convierte distancia euclidiana de FaceRecognitionNet (ResNet-34 128D alineado a los 68 landmarks
 * faciales: ojos, cejas, nariz, labios y contorno — independiente del cabello) a similitud 0-100
 * calibrada al umbral oficial de face-api (0.60) para documento grabado en gris vs selfie real:
 * - d <= 0.60 -> [85, 100] (misma persona aprobada)
 * - 0.60 < d <= 0.68 -> [70, 85) (inconcluso / revisión manual)
 * - d > 0.68 -> [0, 70) (personas distintas -> rechazado)
 */
function euclideanDistanceToSimilarity(distance) {
  const d = Number(distance);
  if (!Number.isFinite(d) || d < 0) return 0;
  if (d <= 0.6) {
    return Number((100 - (d / 0.6) * 15).toFixed(2));
  }
  if (d <= 0.68) {
    return Number((85 - ((d - 0.6) / 0.08) * 15).toFixed(2));
  }
  return Number(Math.max(0, 70 - ((d - 0.68) / 0.32) * 70).toFixed(2));
}

class LocalTesseractFaceApiProvider extends KycProviderInterface {
  constructor() {
    super('local_tesseract_faceapi');
  }

  isConfigured() {
    return REQUIRED_MODEL_MANIFESTS.every((f) => fs.existsSync(path.join(MODELS_DIR, f)));
  }

  assertConfigured() {
    if (!this.isConfigured()) {
      const err = new Error(
        'Modelos locales de verificación facial no encontrados en backend/models/.'
      );
      err.statusCode = 503;
      err.code = 'KYC_LOCAL_MODELS_MISSING';
      throw err;
    }
  }

  async analyzeDocumentOcr(imageBuffer) {
    this.assertConfigured();
    const requestId = `local-ocr-${crypto.randomUUID().slice(0, 12)}`;

    // Preprocesar imagen para maximizar nitidez de texto de cédula digital/amarilla y tarjeta
    const preprocessed = await sharp(imageBuffer)
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .grayscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();

    const result = await new Promise((resolve, reject) => {
      tesseractSerialChain = tesseractSerialChain.then(async () => {
        try {
          const worker = await getTesseractWorker();
          const ocrOut = await worker.recognize(preprocessed);
          resolve(ocrOut);
        } catch (err) {
          reject(err);
        }
      });
    });

    const rawLines = Array.isArray(result?.data?.lines) ? result.data.lines : [];
    let lines = rawLines
      .map((l) => ({
        text: String(l?.text || '').trim(),
        confidence: Number(l?.confidence || 0),
      }))
      .filter((l) => l.text.replace(/[^A-Za-z0-9]/g, '').length >= 2);

    const rawText = String(result?.data?.text || '').trim();
    if (lines.length === 0 && rawText) {
      const globalConf = Number(result?.data?.confidence || 0);
      lines = rawText
        .split(/\r?\n/)
        .map((t) => ({ text: t.trim(), confidence: globalConf }))
        .filter((l) => l.text.replace(/[^A-Za-z0-9]/g, '').length >= 2);
    }

    // Calcular confianza sobre líneas legibles (evita que textura del fondo u hologramas bajen artificialmente el promedio)
    const signalLines = lines.filter(
      (l) => l.confidence >= 25 && l.text.replace(/[^A-Za-z0-9]/g, '').length >= 3
    );
    const confSource = signalLines.length >= 2 ? signalLines : lines;
    const avgConfidence = confSource.length
      ? Number((confSource.reduce((acc, l) => acc + l.confidence, 0) / confSource.length).toFixed(2))
      : 0;

    return {
      providerId: requestId,
      fullText: lines.map((l) => l.text).join('\n'),
      lines,
      avgConfidence,
    };
  }

  async detectSingleFace(imageBuffer) {
    this.assertConfigured();
    const requestId = `local-face-${crypto.randomUUID().slice(0, 12)}`;
    const { tf, faceapi } = await ensureFaceApiReady();
    const quality = await computeImageQualityMetrics(imageBuffer);
    const tensor = await imageBufferToRgbTensor(tf, imageBuffer, 800);

    try {
      const detections = await faceapi
        .detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 }))
        .withFaceLandmarks();

      const primary = detections[0] || null;
      const confidence = primary ? Number((primary.detection.score * 100).toFixed(2)) : 0;
      const poseOk = primary ? evaluatePoseFromLandmarks(primary.landmarks) : false;

      return {
        providerId: requestId,
        faceCount: detections.length,
        confidence,
        brightness: quality.brightness,
        sharpness: quality.sharpness,
        eyesOpen: Boolean(primary),
        poseOk,
      };
    } finally {
      tensor.dispose();
    }
  }

  async compareFaces(sourceImageBuffer, targetImageBuffer, similarityThreshold = 85) {
    this.assertConfigured();
    const requestId = `local-cmp-${crypto.randomUUID().slice(0, 12)}`;
    const { tf, faceapi } = await ensureFaceApiReady();

    // Evaluar tanto en color directo como en escala de grises normalizada (reduce la brecha
    // entre la foto grabada en láser gris de la cédula digital y la selfie a color).
    const srcTensorRgb = await imageBufferToRgbTensor(tf, sourceImageBuffer, 1100);
    const tgtTensorRgb = await imageBufferToRgbTensor(tf, targetImageBuffer, 960);
    const srcTensorGray = await imageBufferToRgbTensor(tf, sourceImageBuffer, 1100, {
      grayscaleNormalize: true,
    });
    const tgtTensorGray = await imageBufferToRgbTensor(tf, targetImageBuffer, 960, {
      grayscaleNormalize: true,
    });

    try {
      const options = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.38 });
      const pickLargest = (list) =>
        list.reduce((best, cur) => {
          const areaCur = cur.detection.box.width * cur.detection.box.height;
          const areaBest = best ? best.detection.box.width * best.detection.box.height : -1;
          return areaCur > areaBest ? cur : best;
        }, null);

      const [srcRgbDet, tgtRgbDet, srcGrayDet, tgtGrayDet] = await Promise.all([
        faceapi.detectAllFaces(srcTensorRgb, options).withFaceLandmarks().withFaceDescriptors(),
        faceapi.detectAllFaces(tgtTensorRgb, options).withFaceLandmarks().withFaceDescriptors(),
        faceapi.detectAllFaces(srcTensorGray, options).withFaceLandmarks().withFaceDescriptors(),
        faceapi.detectAllFaces(tgtTensorGray, options).withFaceLandmarks().withFaceDescriptors(),
      ]);

      const distances = [];
      if (srcRgbDet.length && tgtRgbDet.length) {
        distances.push(
          faceapi.euclideanDistance(
            pickLargest(srcRgbDet).descriptor,
            pickLargest(tgtRgbDet).descriptor
          )
        );
      }
      if (srcGrayDet.length && tgtGrayDet.length) {
        distances.push(
          faceapi.euclideanDistance(
            pickLargest(srcGrayDet).descriptor,
            pickLargest(tgtGrayDet).descriptor
          )
        );
      }

      const sourceFaceDetected = srcRgbDet.length > 0 || srcGrayDet.length > 0;
      const targetFaceCount = Math.max(tgtRgbDet.length, tgtGrayDet.length);

      if (!distances.length) {
        return {
          providerId: requestId,
          matched: false,
          similarity: 0,
          sourceFaceDetected,
          targetFaceCount,
        };
      }

      const bestDistance = Math.min(...distances);
      const similarity = euclideanDistanceToSimilarity(bestDistance);

      return {
        providerId: requestId,
        matched: similarity >= Number(similarityThreshold),
        similarity,
        sourceFaceDetected: true,
        targetFaceCount,
      };
    } finally {
      srcTensorRgb.dispose();
      tgtTensorRgb.dispose();
      srcTensorGray.dispose();
      tgtTensorGray.dispose();
    }
  }
}

module.exports = {
  LocalTesseractFaceApiProvider,
  euclideanDistanceToSimilarity,
  MODELS_DIR,
};
