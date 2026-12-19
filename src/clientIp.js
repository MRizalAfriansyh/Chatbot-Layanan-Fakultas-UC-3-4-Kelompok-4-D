// Menentukan alamat klien untuk pembatas laju.
// Di balik proxy hosting (Render, Railway, dll.) alamat soket adalah alamat proxy, bukan pengguna,
// sehingga alamat asli dibaca dari header X-Forwarded-For hanya bila TRUST_PROXY=true.
export function getClientIp(request, trustProxy = process.env.TRUST_PROXY === 'true') {
  if (trustProxy) {
    const forwarded = request.headers['x-forwarded-for'];
    const firstAddress = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
    if (firstAddress !== '') return firstAddress;
  }
  return request.socket.remoteAddress ?? 'unknown';
}
