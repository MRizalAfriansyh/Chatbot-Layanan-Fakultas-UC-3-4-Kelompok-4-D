import { maxMessageLength, ratingValues } from '../config.js';
import { ValidationError } from '../errors.js';

// Memastikan pesan pengguna sesuai aturan bisnis (FR-04). Mengembalikan teks yang sudah di-trim.
export function validateUserMessage(rawMessage) {
  if (typeof rawMessage !== 'string') {
    throw new ValidationError('Pesan harus berupa teks.');
  }
  const trimmedMessage = rawMessage.trim();
  if (trimmedMessage === '') {
    throw new ValidationError('Pesan tidak boleh kosong.');
  }
  if (trimmedMessage.length > maxMessageLength) {
    throw new ValidationError(`Pesan maksimal ${maxMessageLength} karakter.`);
  }
  return trimmedMessage;
}

export function validateSessionToken(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.trim() === '') {
    throw new ValidationError('Token sesi tidak valid.');
  }
  return rawToken.trim();
}

export function validateMessageId(rawId) {
  const messageId = Number(rawId);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    throw new ValidationError('ID pesan tidak valid.');
  }
  return messageId;
}

export function validateRating(rawRating) {
  if (!ratingValues.includes(rawRating)) {
    throw new ValidationError('Penilaian harus "up" atau "down".');
  }
  return rawRating;
}
