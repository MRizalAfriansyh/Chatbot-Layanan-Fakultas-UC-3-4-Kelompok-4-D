// Pembatas laju sederhana (jendela geser di memori) per kunci, mis. alamat IP.
export function createRateLimiter({ maxRequests, windowMs }, now = () => Date.now()) {
  const hitsByKey = new Map();

  return function isAllowed(key) {
    const currentTime = now();
    const recentHits = (hitsByKey.get(key) ?? []).filter((time) => currentTime - time < windowMs);
    if (recentHits.length >= maxRequests) {
      hitsByKey.set(key, recentHits);
      return false;
    }
    recentHits.push(currentTime);
    hitsByKey.set(key, recentHits);
    return true;
  };
}
