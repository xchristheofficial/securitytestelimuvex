import QR from 'qrcode';
/** A QR code as a drawing rather than a photo: sharp at any print size, and made without the graphics chip, which is slow to answer inside Android apps. */
export const qrImage = async (text: string): Promise<string> => `data:image/svg+xml,${encodeURIComponent(await QR.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }))}`;
