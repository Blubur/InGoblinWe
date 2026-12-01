// Página principal de la plataforma (host central, p. ej. ingoblin.com).
// Los foros de cada comunidad no pasan por aquí: ver app/page.tsx.
import { Fredoka } from 'next/font/google';
import Image from 'next/image';
import Link from 'next/link';
import styles from './LandingPage.module.css';

const fredoka = Fredoka({ subsets: ['latin'], weight: ['500', '600', '700'], display: 'swap' });

const SPARK = 'M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z';

export function LandingPage() {
  return (
    <div className={`${styles.page} ${fredoka.className}`}>
      <div className={`${styles.blob} ${styles.b1}`} aria-hidden="true" />
      <div className={`${styles.blob} ${styles.b2}`} aria-hidden="true" />
      {(['s1', 's2', 's3', 's4', 's5'] as const).map((name) => (
        <svg key={name} className={`${styles.spark} ${styles[name]}`} viewBox="0 0 24 24" aria-hidden="true">
          <path d={SPARK} />
        </svg>
      ))}

      <Image className={styles.mascot} src="/icon.svg" alt="Goblins" width={240} height={240} priority unoptimized />
      <h1 className={styles.title}>Goblins</h1>
      <p className={styles.tagline}>Foros de rol, a tu manera.</p>
      <Link className={styles.button} href="/login">
        Entrar
      </Link>
      <p className={styles.note}>Acceso privado ♡</p>
    </div>
  );
}
