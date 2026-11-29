import { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Navbar, type Theme } from './components/Navbar';
import { ImportModal } from './components/ImportModal';
import { HomePage } from './pages/HomePage';
import { SandboxPage } from './pages/SandboxPage';
import { DiagnosePage } from './pages/DiagnosePage';
import { ExportPage } from './pages/ExportPage';
import { BenchmarkPage } from './pages/BenchmarkPage';
import { useHashRoute } from './lib/useHashRoute';
import { WorkbenchProvider } from './lib/workbench';
import styles from './App.module.css';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const EASE_IN: [number, number, number, number] = [0.7, 0, 0.84, 0];

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useState<Theme>('light');
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const scenario = route.params.get('scenario');

  return (
    <WorkbenchProvider>
      <MotionConfig reducedMotion="user">
        <div className={styles.app}>
        <Navbar
          current={route.page}
          theme={theme}
          onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          onOpenImport={() => setImportOpen(true)}
        />

        <main className={styles.main}>
          <AnimatePresence
            mode="wait"
            initial={false}
            onExitComplete={() => window.scrollTo(0, 0)}
          >
            <motion.div
              key={route.page}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_IN } }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              {route.page === 'home' ? <HomePage /> : null}
              {route.page === 'sandbox' ? <SandboxPage scenario={scenario} /> : null}
              {route.page === 'diagnose' ? <DiagnosePage scenario={scenario} /> : null}
              {route.page === 'export' ? <ExportPage /> : null}
              {route.page === 'benchmark' ? <BenchmarkPage /> : null}
            </motion.div>
          </AnimatePresence>
        </main>

        <AnimatePresence>
          {importOpen ? <ImportModal key="import-modal" onClose={() => setImportOpen(false)} /> : null}
        </AnimatePresence>
      </div>
      </MotionConfig>
    </WorkbenchProvider>
  );
}