export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.VERCEL)) {
    const { registerOTel } = await import('@vercel/otel');
    registerOTel({ serviceName: 'qa-management-system' });
  }
}
