import { AnimatePresence, motion } from 'framer-motion';
import { Activity, FolderOpen, Moon, Sun } from 'lucide-react';
import type { PageKey } from '../lib/useHashRoute';
import styles from './Navbar.module.css';

export type Theme = 'light' | 'dark';

type NavbarProps = {
  current: PageKey;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenImport: () => void;
};

const LINKS: readonly { key: PageKey; label: string; href: string }[] = [
  { key: 'home', label: '首页', href: '#/' },
  { key: 'sandbox', label: '显存沙盘', href: '#/sandbox' },
  { key: 'diagnose', label: '报错急救', href: '#/diagnose' },
  { key: 'export', label: '导出脚本', href: '#/export' },
  { key: 'benchmark', label: '真机校准', href: '#/benchmark' },
];

const PILL_TRANSITION = { type: 'spring', stiffness: 420, damping: 32 } as const;
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function Navbar({ current, theme, onToggleTheme, onOpenImport }: NavbarProps) {
  return (
    <header className={styles.nav}>
      <div className={styles.inner}>
        <a className={styles.brand} href="#/" aria-label="显存医生首页">
          <span className={styles.logo} aria-hidden="true">
            <Activity size={16} strokeWidth={2} />
          </span>
          <span className={styles.brandName}>显存医生</span>
        </a>

        <nav className={styles.links} aria-label="主导航">
          {LINKS.map((link) => {
            const isActive = current === link.key;
            return (
              <a
                key={link.key}
                className={`${styles.link} ${isActive ? styles.linkActive : ''}`}
                href={link.href}
                aria-current={isActive ? 'page' : undefined}
              >
                {isActive ? (
                  <motion.span
                    layoutId="nav-active-pill"
                    className={styles.pill}
                    transition={PILL_TRANSITION}
                    aria-hidden="true"
                  />
                ) : null}
                <span className={styles.linkLabel}>{link.label}</span>
              </a>
            );
          })}
        </nav>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.importButton}
            onClick={onOpenImport}
            aria-label="导入本机"
          >
            <FolderOpen size={16} strokeWidth={1.8} aria-hidden="true" />
            <span className={styles.importLabel}>导入本机</span>
          </button>
          <button
            type="button"
            className={styles.iconButton}
            onClick={onToggleTheme}
            aria-label={theme === 'light' ? '切换到暗色主题' : '切换到亮色主题'}
            title={theme === 'light' ? '切换到暗色主题' : '切换到亮色主题'}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                className={styles.themeIcon}
                initial={{ opacity: 0, rotate: -25, scale: 0.9 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 20, scale: 0.9 }}
                transition={{ duration: 0.14, ease: EASE_OUT }}
                aria-hidden="true"
              >
                {theme === 'light' ? (
                  <Moon size={17} strokeWidth={1.8} />
                ) : (
                  <Sun size={17} strokeWidth={1.8} />
                )}
              </motion.span>
            </AnimatePresence>
          </button>
        </div>
      </div>
    </header>
  );
}