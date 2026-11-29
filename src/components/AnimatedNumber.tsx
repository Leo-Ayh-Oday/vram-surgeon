import { useEffect, useState } from 'react';
import { animate, useMotionValue, useReducedMotion } from 'framer-motion';
import { formatGib } from '../lib/vram';

type AnimatedNumberProps = {
  value: number;
  animated?: boolean;
};

export function AnimatedNumber({ value, animated = true }: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const motionValue = useMotionValue(value);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!animated || reduceMotion || motionValue.get() === value) {
      motionValue.set(value);
      setDisplay(value);
      return;
    }
    const unsubscribe = motionValue.on('change', (latest) => setDisplay(latest));
    const controls = animate(motionValue, value, {
      type: 'spring',
      stiffness: 420,
      damping: 32,
      velocity: motionValue.getVelocity(),
    });
    return () => {
      unsubscribe();
      controls.stop();
    };
  }, [value, animated, reduceMotion, motionValue]);

  return <>{formatGib(display)}</>;
}