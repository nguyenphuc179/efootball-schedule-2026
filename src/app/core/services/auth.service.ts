import { Injectable, effect, inject, signal, computed } from '@angular/core';
import {
  Auth,
  GoogleAuthProvider,
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from '@angular/fire/auth';
import { Firestore, doc, docData, getDoc, setDoc, updateDoc } from '@angular/fire/firestore';
import { toSignal } from '@angular/core/rxjs-interop';
import { Observable, of, switchMap } from 'rxjs';
import { AppUser, UiVersion, UserRole, createDefaultAppUser } from '../../models/user.model';

/**
 * Central authentication + role resolution service.
 * - `firebaseUser()` mirrors Firebase Auth's current user (null = signed out / guest).
 * - `appUser()` mirrors the matching `users/{uid}` Firestore profile (role, favorites, etc).
 * - `isAdmin()` / `isSignedIn()` are convenience computed signals used by guards & templates.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private auth = inject(Auth);
  private firestore = inject(Firestore);

  /** When the signed-in user last changed (sign-in / sign-out), in ms. */
  lastAuthChangeAt = 0;

  private firebaseUser$ = new Observable<User | null>((subscriber) =>
    onAuthStateChanged(this.auth, (user) => {
      this.lastAuthChangeAt = Date.now();
      subscriber.next(user);
    })
  );

  readonly firebaseUser = toSignal(this.firebaseUser$, { initialValue: undefined });

  private appUser$: Observable<AppUser | null> = this.firebaseUser$.pipe(
    switchMap((user) => {
      if (!user) return of(null);
      const ref = doc(this.firestore, `users/${user.uid}`);
      return docData(ref) as Observable<AppUser | null>;
    })
  );

  readonly appUser = toSignal(this.appUser$, { initialValue: undefined });

  readonly isAuthResolved = computed(() => this.firebaseUser() !== undefined);
  /** Auth resolved AND, when signed in, the `users/{uid}` profile (which carries the role) has
   *  arrived — role checks like `isAdmin()` are only meaningful after this. */
  readonly isProfileResolved = computed(
    () => this.firebaseUser() === null || (!!this.firebaseUser() && this.appUser() !== undefined)
  );
  readonly isSignedIn = computed(() => !!this.firebaseUser());
  readonly isAdmin = computed(() => this.appUser()?.role === 'admin' && !this.appUser()?.disabled);
  readonly displayName = computed(
    () =>
      this.appUser()?.systemDisplayName?.trim() ||
      this.appUser()?.displayName ||
      this.firebaseUser()?.displayName ||
      'Guest'
  );

  constructor() {
    // If an admin disables this account (even mid-session), drop it immediately.
    effect(() => {
      if (this.firebaseUser() && this.appUser()?.disabled) {
        signOut(this.auth);
      }
    });
  }

  async loginWithGoogle(): Promise<void> {
    const provider = new GoogleAuthProvider();
    // Signing out only clears Firebase's own session, not the browser's underlying Google session —
    // without this, Google silently re-authenticates whichever account is already active instead of
    // letting the user pick (or confirm) one, so "log out then log back in" looked like a stuck session.
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(this.auth, provider);
    await this.ensureUserProfile(
      cred.user.uid,
      cred.user.email,
      cred.user.displayName,
      cred.user.photoURL
    );
    await this.enforceNotDisabled(cred.user.uid);
  }

  /** Signs out + throws a Firebase-style error when the profile is flagged `disabled`. */
  private async enforceNotDisabled(uid: string): Promise<void> {
    const snap = await getDoc(doc(this.firestore, `users/${uid}`));
    if (snap.exists() && snap.data()?.['disabled'] === true) {
      await signOut(this.auth);
      throw { code: 'auth/user-disabled', message: 'This account has been disabled.' };
    }
  }

  async logout(): Promise<void> {
    await signOut(this.auth);
  }

  /** Creates the Firestore profile document on first sign-in (idempotent). */
  private async ensureUserProfile(
    uid: string,
    email: string | null,
    displayName: string | null,
    photoURL: string | null
  ): Promise<void> {
    const ref = doc(this.firestore, `users/${uid}`);
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, createDefaultAppUser(uid, email, displayName, photoURL));
    }
  }

  /** Admin-only role change (also enforced server-side by firestore.rules). */
  async setUserRole(uid: string, role: UserRole): Promise<void> {
    await updateDoc(doc(this.firestore, `users/${uid}`), { role });
  }

  /** Admin-only lock-out toggle (also enforced server-side by firestore.rules). */
  async setUserDisabled(uid: string, disabled: boolean): Promise<void> {
    await updateDoc(doc(this.firestore, `users/${uid}`), { disabled });
  }

  /**
   * Set (or clear, with `null`) the app-wide display-name override. The login `displayName` is
   * never touched. firestore.rules allow this for an admin editing anyone, or a user editing
   * their own profile (role/disabled stay frozen).
   */
  async setUserSystemDisplayName(uid: string, name: string | null): Promise<void> {
    const value = name?.trim() ? name.trim() : null;
    await updateDoc(doc(this.firestore, `users/${uid}`), { systemDisplayName: value });
  }

  /**
   * Sets (or clears, with `null`) a user's avatar. Self-service from the Profile page; also
   * reused by the admin Members panel so an admin can upload a photo on a member's behalf (e.g.
   * someone who never got around to setting one). firestore.rules allow this for an admin editing
   * anyone, or a user editing their own profile.
   */
  async setUserPhotoURL(uid: string, photoURL: string | null): Promise<void> {
    await updateDoc(doc(this.firestore, `users/${uid}`), { photoURL });
  }

  /** Remembers the user's old/new UI pick on their own profile (a self-edit firestore.rules allow). */
  async setUserUiVersion(uid: string, uiVersion: UiVersion): Promise<void> {
    await updateDoc(doc(this.firestore, `users/${uid}`), { uiVersion });
  }
}
