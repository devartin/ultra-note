/** Whether this iPhone can recognise its owner, and whether that opens this workspace. Asking never shows a prompt. */
import { useEffect, useState } from 'react';
import { native, type BiometricStatus } from '../native';

export type Biometry = BiometricStatus['kind'];

export const biometryName = (kind: Biometry): string => (kind === 'touch' ? 'Touch ID' : 'Face ID');

/** Null until the phone has answered. */
export function useBiometry(): [BiometricStatus | null, (s: BiometricStatus) => void] {
  const [status, setStatus] = useState<BiometricStatus | null>(null);
  useEffect(() => {
    let live = true;
    void native.biometric().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, []);
  return [status, setStatus];
}
