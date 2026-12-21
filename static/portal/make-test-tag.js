// Writes the QR test image for the phone run.
import QRCode from 'qrcode';

await QRCode.toFile(new URL('test-tag.png', import.meta.url).pathname,
  'https://catena.example/tag?tag=K7M2QX9RTA', { errorCorrectionLevel: 'H', width: 800, margin: 4 });
