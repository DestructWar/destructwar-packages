export type ImageErrorCode = 'INVALID_OPTION' | 'NOT_AN_IMAGE' | 'NOT_ALLOWED' | 'TOO_LARGE' | 'DAMAGED' | 'TIMEOUT' | 'BUSY' | 'EXISTS';
export class ImageError extends Error { override readonly name = 'ImageError'; constructor(readonly code: ImageErrorCode, message: string, options?: ErrorOptions) { super(message, options); } }
export const invalid = (message: string): ImageError => new ImageError('INVALID_OPTION', message);
