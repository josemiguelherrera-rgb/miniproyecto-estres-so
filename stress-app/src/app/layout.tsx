import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Monitor & Generador de Estrés - Univalle SO',
  description: 'Simulador de carga HTTP y PostgreSQL en Next.js 14',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, sans-serif', backgroundColor: '#0f172a', color: '#f8fafc' }}>
        {children}
      </body>
    </html>
  );
}
