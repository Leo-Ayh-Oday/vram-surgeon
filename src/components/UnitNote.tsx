import styles from './UnitNote.module.css';

export function UnitNote({ className = '' }: { className?: string }) {
  return (
    <p className={`${styles.note} ${className}`.trim()}>
      1 GB ≡ 1 GiB = 1024³ Bytes，与 PyTorch 口径一致
    </p>
  );
}
