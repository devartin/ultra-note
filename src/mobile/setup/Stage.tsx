/**
 * A full screen outside the app: first run and the lock. There is no tab bar and no stack here, so it has its own bar
 * (Back, or nothing), its own scroller and a foot that rides on the keyboard.
 */
import { ChevronLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { usePhoneEnv } from '../env';
import { PhoneHost } from '../kit/PhoneHost';
import './setup.css';

export interface StageProps {
  /** Which screen this is: when it changes, the new title takes the focus and the content starts at the top. */
  step: string;
  title: ReactNode;
  sub?: ReactNode;
  onBack?(): void;
  /** Under the content, above the keyboard: the main key and at most one text key. */
  foot?: ReactNode;
  /** `lock`: the chassis instead of the floor, and the title in the upper third. */
  look?: 'welcome' | 'lock';
  children?: ReactNode;
}

export function Stage({ step, title, sub, onBack, foot, look = 'welcome', children }: StageProps) {
  usePhoneEnv();
  const head = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
    // The first screen of all leaves the focus alone; a field that asked for it keeps it.
    if (first.current) first.current = false;
    else if (!scroller.current?.parentElement?.contains(document.activeElement)) head.current?.focus({ preventScroll: true });
  }, [step]);
  return (
    <>
      <main className="ph-setup-stage" data-look={look}>
        <header className="ph-setup-bar">
          {onBack ? (
            <button type="button" className="ph-back" onClick={onBack} aria-label="Back">
              <ChevronLeft size={24} strokeWidth={1.75} aria-hidden />
              <span>Back</span>
            </button>
          ) : null}
        </header>
        <div ref={scroller} className="ph-setup-scroll" data-ph-scroll="">
          <div key={step} className="ph-setup-body">
            <h1 ref={head} tabIndex={-1} className="ph-setup-title">
              {title}
            </h1>
            {sub ? <p className="ph-setup-sub">{sub}</p> : null}
            {children}
          </div>
        </div>
        {foot ? <footer className="ph-setup-foot">{foot}</footer> : null}
      </main>
      <PhoneHost />
      <div className="ph-kb-preview" aria-hidden />
    </>
  );
}
