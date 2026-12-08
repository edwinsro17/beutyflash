/**
 * Archivo: backend/src/modules/kyc/awsKycProvider.js
 * Proveedor KYC real basado en AWS Textract (OCR documental) + AWS Rekognition (detección y comparación facial).
 * - Firma peticiones HTTPS con AWS Signature Version 4 (sin dependencias externas adicionales).
 * - NUNCA simula resultados ni auto-aprueba si faltan credenciales: lanza 503 KYC_PROVIDER_NOT_CONFIGURED.
 * - NUNCA loguea imágenes, números de cédula ni datos personales extraídos.
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { KycProviderInterface } = require('./kycProvider.interface');

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function getSignatureKey(secretKey, dateStamp, regionName, serviceName) {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, regionName);
  const kService = hmacSha256(kRegion, serviceName);
  return hmacSha256(kService, 'aws4_request');
}

function buildAwsSignedHeaders({ service, target, region, accessKeyId, secretAccessKey, bodyString }) {
  const host = `${service}.${region}.amazonaws.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const contentType = 'application/x-amz-json-1.1';
  const payloadHash = sha256Hex(bodyString);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-date:${amzDate}\n` +
    `x-amz-target:${target}\n`;
  const signedHeaders = 'content-type;host;x-amz-date;x-amz-target';

  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSignatureKey(secretAccessKey, dateStamp, region, service);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    endpoint: `https://${host}/`,
    headers: {
      'Content-Type': contentType,
      'X-Amz-Date': amzDate,
      'X-Amz-Target': target,
      Authorization: authorization,
    },
  };
}

class AwsKycProvider extends KycProviderInterface {
  constructor(config = {}) {
    super('aws_textract_rekognition');
    this.region = (config.region || env.AWS_REGION || 'us-east-1').trim();
    this.accessKeyId = (config.accessKeyId || env.AWS_ACCESS_KEY_ID || '').trim();
    this.secretAccessKey = (config.secretAccessKey || env.AWS_SECRET_ACCESS_KEY || '').trim();
  }

  isConfigured() {
    return Boolean(this.accessKeyId && this.secretAccessKey && this.region);
  }

  assertConfigured() {
    if (!this.isConfigured()) {
      const err = new Error(
        'Servicio de verificación de identidad no configurado en el servidor. Configura AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY y AWS_REGION.'
      );
      err.statusCode = 503;
      err.code = 'KYC_PROVIDER_NOT_CONFIGURED';
      throw err;
    }
  }

  async invokeAwsJson(service, target, payloadObj) {
    this.assertConfigured();
    const bodyString = JSON.stringify(payloadObj);
    const { endpoint, headers } = buildAwsSignedHeaders({
      service,
      target,
      region: this.region,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      bodyString,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: bodyString,
        signal: controller.signal,
      });
      const requestId = res.headers.get('x-amzn-requestid') || `aws-${Date.now()}`;
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(json.Message || json.message || `Error del proveedor KYC (${res.status}).`);
        err.statusCode = res.status >= 500 ? 502 : 422;
        err.code = json.__type || 'KYC_PROVIDER_ERROR';
        throw err;
      }
      return { data: json, requestId };
    } finally {
      clearTimeout(timer);
    }
  }

  async analyzeDocumentOcr(imageBuffer) {
    const { data, requestId } = await this.invokeAwsJson('textract', 'Textract.DetectDocumentText', {
      Document: { Bytes: imageBuffer.toString('base64') },
    });

    const blocks = Array.isArray(data.Blocks) ? data.Blocks : [];
    const lines = blocks
      .filter((b) => b.BlockType === 'LINE' && b.Text)
      .map((b) => ({
        text: String(b.Text).trim(),
        confidence: Number(b.Confidence || 0),
      }));

    const avgConfidence = lines.length
      ? Number((lines.reduce((acc, l) => acc + l.confidence, 0) / lines.length).toFixed(2))
      : 0;

    return {
      providerId: requestId,
      fullText: lines.map((l) => l.text).join('\n'),
      lines,
      avgConfidence,
    };
  }

  async detectSingleFace(imageBuffer) {
    const { data, requestId } = await this.invokeAwsJson('rekognition', 'RekognitionService.DetectFaces', {
      Image: { Bytes: imageBuffer.toString('base64') },
      Attributes: ['ALL'],
    });

    const faces = Array.isArray(data.FaceDetails) ? data.FaceDetails : [];
    const primary = faces[0] || null;
    const brightness = Number(primary?.Quality?.Brightness ?? 0);
    const sharpness = Number(primary?.Quality?.Sharpness ?? 0);
    const confidence = Number(primary?.Confidence ?? 0);
    const pose = primary?.Pose || {};
    const poseOk =
      Math.abs(Number(pose.Yaw || 0)) <= 35 &&
      Math.abs(Number(pose.Pitch || 0)) <= 30 &&
      Math.abs(Number(pose.Roll || 0)) <= 30;
    const eyesOpen = primary?.EyesOpen ? primary.EyesOpen.Value !== false : true;

    return {
      providerId: requestId,
      faceCount: faces.length,
      confidence: Number(confidence.toFixed(2)),
      brightness: Number(brightness.toFixed(2)),
      sharpness: Number(sharpness.toFixed(2)),
      eyesOpen,
      poseOk,
    };
  }

  async compareFaces(sourceImageBuffer, targetImageBuffer, similarityThreshold = 85) {
    try {
      const { data, requestId } = await this.invokeAwsJson(
        'rekognition',
        'RekognitionService.CompareFaces',
        {
          SourceImage: { Bytes: sourceImageBuffer.toString('base64') },
          TargetImage: { Bytes: targetImageBuffer.toString('base64') },
          SimilarityThreshold: 0,
        }
      );

      const matches = Array.isArray(data.FaceMatches) ? data.FaceMatches : [];
      const unmatched = Array.isArray(data.UnmatchedFaces) ? data.UnmatchedFaces : [];
      const bestMatch = matches.reduce(
        (best, cur) => (Number(cur.Similarity || 0) > Number(best?.Similarity || 0) ? cur : best),
        null
      );
      const similarity = Number((bestMatch?.Similarity ?? 0).toFixed(2));
      const targetFaceCount = matches.length + unmatched.length;

      return {
        providerId: requestId,
        matched: similarity >= Number(similarityThreshold),
        similarity,
        sourceFaceDetected: Boolean(data.SourceImageFace),
        targetFaceCount,
      };
    } catch (err) {
      if (String(err.code || '').includes('InvalidParameterException')) {
        return {
          providerId: `aws-invalid-${Date.now()}`,
          matched: false,
          similarity: 0,
          sourceFaceDetected: false,
          targetFaceCount: 0,
        };
      }
      throw err;
    }
  }
}

module.exports = { AwsKycProvider };
