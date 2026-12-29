// Global Privacy Control for scripts that read it instead of the request header.
Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, enumerable: true, get: () => true });
