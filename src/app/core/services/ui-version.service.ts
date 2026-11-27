import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from './auth.service';
import { UiVersion } from '../../models/user.model';

const STORAGE_KEY = 'pitchpro-ui';
/** What a user who never picked gets. Flip to 'v2' once the new UI is the one to roll out. */
const DEFAULT_VERSION: UiVersion = 'v1';

/**
 * Old / new UI switch. The redesign ships screen by screen: a screen that has a v2 renders it
 * through a small host component (`@if (ui.isV2()) { <v2/> } @else { <v1/> }`), every other
 * screen simply stays on v1 — so switching never lands on a missing page, and the URL, the data
 * and the services are the same either way.
 *
 * The pick is kept in localStorage (instant on reload, works signed out) and, when signed in, on
 * `users/{uid}.uiVersion` so it follows the user to another device. `html[data-theme-ui="v2"]`
 * (plus the `ui-v2` class) is set with it: the v2 theme in src/ui-v2.css keys off that attribute,
 * and index.html sets it before first paint so there is no flash of the old palette.
 */
@Injectable({ providedIn: 'root' })
export class UiVersionService {
  private auth = inject(AuthService);

  readonly version = signal<UiVersion>(this.read() ?? DEFAULT_VERSION);
  readonly isV2 = computed(() => this.version() === 'v2');

  /** Set once the user picks on this device, so a stale profile value can't override it. */
  private pickedHere = false;

  constructor() {
    effect(() => {
      const v = this.version();
      try {
        localStorage.setItem(STORAGE_KEY, v);
      } catch {
        /* private mode / storage disabled */
      }
      document.documentElement.classList.toggle('ui-v2', v === 'v2');
      // The v2 theme tokens (src/ui-v2.css) key off this attribute.
      if (v === 'v2') document.documentElement.setAttribute('data-theme-ui', 'v2');
      else document.documentElement.removeAttribute('data-theme-ui');
    });

    // Adopt the pick saved on the profile (e.g. made on another device) once it loads.
    effect(() => {
      const saved = this.auth.appUser()?.uiVersion;
      if ((saved === 'v1' || saved === 'v2') && !this.pickedHere) {
        untracked(() => this.version.set(saved));
      }
    });
  }

  set(v: UiVersion): void {
    this.pickedHere = true;
    this.version.set(v);
    const uid = this.auth.firebaseUser()?.uid;
    if (uid && this.auth.appUser()?.uiVersion !== v) {
      this.auth.setUserUiVersion(uid, v).catch(() => undefined); // best effort; localStorage has it
    }
  }

  private read(): UiVersion | null {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v === 'v1' || v === 'v2' ? v : null;
    } catch {
      return null;
    }
  }
}
