import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'NOC Stress Lab • Univalle Sistemas Operativos',
  description: 'Plataforma de Telemetría y Simulación de Estrés HTTP / PostgreSQL',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
