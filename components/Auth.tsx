
import React, { useState, useEffect, useRef } from 'react';
import { storage } from '../services/storage';
import { Teacher, Availability } from '../types';
import { User, Lock, Key, ArrowRight, CheckCircle, Copy, AlertCircle, LayoutGrid, Info, ArrowLeft, ShieldCheck, GraduationCap, ChevronRight, Eye, EyeOff, Clock, School, Loader2, Mail, RefreshCw, Sparkles, Check, Calendar, Users } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';
import { CURRENT_APP_VERSION, CURRENT_VERSION_NAME } from '../services/versioning';

interface AuthProps {
  onLogin: (role: 'TEACHER' | 'ADMIN') => void;
  onSelectPublicView?: () => void;
}

export const Auth: React.FC<AuthProps> = ({ onLogin, onSelectPublicView }) => {
  const [view, setView] = useState<'LOGIN' | 'SIGNUP' | 'RECOVERY' | 'RESET' | 'ABOUT'>('LOGIN');
  const [roleMode, setRoleMode] = useState<'TEACHER' | 'ADMIN'>('TEACHER'); 
  
  const [formData, setFormData] = useState({ name: '', username: '', email: '', password: '', recoveryCode: '', newPassword: '', confirmNewPassword: '' });
  const [signupStep, setSignupStep] = useState<'DETAILS' | 'VERIFY_CODE'>('DETAILS');
  const [recoveryMode, setRecoveryMode] = useState<'EMAIL_CODE' | 'ADMIN_KEY'>('EMAIL_CODE');
  const [recoveryStep, setRecoveryStep] = useState<'REQUEST' | 'VERIFY_CODE'>('REQUEST');
  const [resetTarget, setResetTarget] = useState<{ accountId: string; role: 'TEACHER' | 'ADMIN'; maskedEmail: string; sender?: string } | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [dispatchSender, setDispatchSender] = useState<string>('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [error, setError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');
  const [recoveryCodeDisplay, setRecoveryCodeDisplay] = useState<string | null>(null);
  const [pendingVerification, setPendingVerification] = useState<{
    name: string;
    username: string;
    teacherId?: string;
    schoolName: string;
    email?: string;
  } | null>(null);
  const [recoveringAccount, setRecoveringAccount] = useState<{ id: string; role: 'TEACHER' | 'ADMIN' } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [dbStatusNotice, setDbStatusNotice] = useState<{ quotaExceeded: boolean; message: string } | null>(null);
  const [setupForm, setSetupForm] = useState({ name: '', username: '', email: '', password: '', confirmPassword: '' });

  const currentSchool = storage.getCurrentSchool() || {
    id: 'ota_total_academy',
    name: 'OTA Total Academy',
    code: 'OTA',
    motto: 'Strictly for the Serious Minded Academics'
  };

  const devTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const handleDevTap = () => {
    const now = Date.now();
    if (now - devTapRef.current.lastAt > 1500) {
      devTapRef.current = { count: 1, lastAt: now };
    } else {
      devTapRef.current = { count: devTapRef.current.count + 1, lastAt: now };
    }
    if (devTapRef.current.count >= 5) {
      devTapRef.current = { count: 0, lastAt: 0 };
      window.dispatchEvent(new CustomEvent('open-developer-console'));
    }
  };

  // Cooldown countdown for resending anti-bot verification code
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Check if system needs one-time initial administrator setup (never show setup when DB is unavailable)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    fetch('/api/auth/setup-status', { signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        if (data.dbUnavailable === true) {
          setNeedsInitialSetup(false);
          setDbStatusNotice({
            quotaExceeded: Boolean(data.quotaExceeded),
            message:
              data.message ||
              (data.quotaExceeded
                ? 'Database read limit reached for today. Your saved timetables and accounts are safe and will load once the limit resets.'
                : 'Database is temporarily unavailable. Your saved timetables and accounts are safe — please try again shortly.'),
          });
          return;
        }
        setDbStatusNotice(null);
        if (data.needsInitialSetup === true) {
          setNeedsInitialSetup(true);
        } else {
          setNeedsInitialSetup(false);
        }
      })
      .catch(() => {
        if (!cancelled) setNeedsInitialSetup(false);
      })
      .finally(() => {
        clearTimeout(timeoutId);
      });
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  // Forced password change modal
  const [mustChangePassUser, setMustChangePassUser] = useState<{ id: string; role: 'TEACHER' | 'ADMIN'; token: string } | null>(null);
  const [newMandatoryPass, setNewMandatoryPass] = useState('');

  // One-time claim modal for an existing admin account with no password hash saved yet
  const [claimAdminUser, setClaimAdminUser] = useState<string | null>(null);
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirmPassword, setClaimConfirmPassword] = useState('');

  // Real-time automatic login upon administrator verification
  useEffect(() => {
    if (!pendingVerification) return;
    let cancelled = false;

    const handleStatusResult = (status: string, rejectionReason?: string) => {
      if (cancelled) return;
      if (status === 'APPROVED') {
        if (pendingVerification.teacherId) {
          storage.setTeacherSession(pendingVerification.teacherId);
        } else {
          const t = storage.getTeachers().find(x => x.username === pendingVerification.username);
          if (t) storage.setTeacherSession(t.id);
        }
        onLogin('TEACHER');
      } else if (status === 'REJECTED' || status === 'NOT_FOUND') {
        const reasonMsg = status === 'REJECTED'
          ? `Registration denied by school administration${rejectionReason ? `: ${rejectionReason}` : '.'}`
          : 'Registration rejected and removed by school administration (flagged as unverified/imposter).';
        setPendingVerification(null);
        setError(reasonMsg);
        setView('LOGIN');
      }
    };

    const checkLocalTeachers = () => {
      const teachers = storage.getTeachers();
      const t = teachers.find(x => x.username === pendingVerification.username || (pendingVerification.teacherId && x.id === pendingVerification.teacherId));
      if (t) {
        if (t.isApproved && t.approvalStatus === 'APPROVED') {
          storage.setTeacherSession(t.id);
          onLogin('TEACHER');
          return true;
        }
        if (t.approvalStatus === 'REJECTED') {
          handleStatusResult('REJECTED', t.rejectionReason);
          return true;
        }
      }
      return false;
    };

    const checkServerApproval = async () => {
      if (checkLocalTeachers()) return;
      try {
        const params = new URLSearchParams();
        if (pendingVerification.teacherId) params.set('teacherId', pendingVerification.teacherId);
        if (pendingVerification.username) params.set('username', pendingVerification.username);
        const res = await fetch(`/api/auth/approval-status?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (data?.status === 'APPROVED' || data?.status === 'REJECTED' || data?.status === 'NOT_FOUND') {
            if (data.status === 'APPROVED') {
              await storage.fetchLatestFromApi(true).catch(() => {});
            }
            handleStatusResult(data.status, data.rejectionReason);
          }
        }
      } catch {}
    };

    const unsub = storage.subscribe(() => { checkLocalTeachers(); });
    checkServerApproval();
    const interval = setInterval(checkServerApproval, 10000);
    return () => {
      cancelled = true;
      unsub();
      clearInterval(interval);
    };
  }, [pendingVerification, onLogin]);

  const switchView = (newView: typeof view, preserveIdentifier = false) => {
    setView(newView);
    setError('');
    if (newView !== 'LOGIN') setSuccessNotice('');
    setSignupStep('DETAILS');
    setRecoveryMode('EMAIL_CODE');
    setRecoveryStep('REQUEST');
    setResetTarget(null);
    setRecoveringAccount(null);
    setVerificationCode('');
    setFormData(prev => ({
      name: '',
      username: preserveIdentifier ? prev.username : '',
      email: '',
      password: '',
      recoveryCode: '',
      newPassword: '',
      confirmNewPassword: ''
    }));
  };

  // Step 1: Send 6-Digit Anti-Bot Verification Code to Email
  const handleSendVerificationCode = async (isResend = false) => {
    if (!formData.name.trim() || !formData.email.trim() || !formData.username.trim() || !formData.password) {
      setError('Please fill in Full Name, Email, Username, and Password.');
      return;
    }

    const cleanEmail = formData.email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setError('Please enter a valid email address (e.g. staff@school.edu).');
      return;
    }

    if (formData.password.length < 4) {
      setError('Password must be at least 4 characters long.');
      return;
    }

    setIsSendingCode(true);
    setError('');

    try {
      const res = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          username: formData.username.trim().toLowerCase(),
          name: formData.name.trim()
        })
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to send verification code.');
        setIsSendingCode(false);
        return;
      }

      // Strictly never auto-fill verification code on any environment
      setVerificationCode('');
      setDispatchSender(typeof data.sender === 'string' ? data.sender : '');
      setSignupStep('VERIFY_CODE');
      setResendCooldown(30);
    } catch (e: any) {
      setError(e?.message || 'Network error: Failed to reach the verification service. Please try again.');
    } finally {
      setIsSendingCode(false);
    }
  };

  // Step 2: Verify 6-Digit Code and Complete Account Creation
  const handleSignup = async () => {
    const cleanCode = verificationCode.trim();
    if (!cleanCode || cleanCode.length !== 6) {
      setError('Please enter the 6-digit verification code sent to your email to verify you are not a bot.');
      return;
    }

    setIsLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          email: formData.email.trim().toLowerCase(),
          username: formData.username.trim().toLowerCase(),
          password: formData.password,
          verificationCode: cleanCode,
          schoolId: currentSchool.id
        })
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to create account.');
        setIsLoading(false);
        return;
      }

      if (data.token) storage.setAuthToken(data.token);
      if (data.customToken) storage.setFirebaseCustomToken(data.customToken);
      if (data.user) {
        storage.mergeTeacherInMemory(data.user);
        storage.fetchLatestFromApi(true).catch(() => {});
      }

      setPendingVerification({
        name: formData.name.trim(),
        username: formData.username.trim().toLowerCase(),
        teacherId: data.user?.id,
        schoolName: currentSchool.name,
        email: formData.email.trim().toLowerCase()
      });
    } catch (e: any) {
      // Strictly enforce authoritative server registration. Do not create local accounts or bypasses on failure.
      setError(e?.message || 'Server registration failed. Please check your network connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!formData.username || !formData.password) {
      setError('Username and password are required.');
      return;
    }
    setIsLoading(true);
    setError('');

    try {
      const attemptLogin = async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 12000);
        try {
          return await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              role: roleMode,
              username: formData.username.trim(),
              password: formData.password
            })
          });
        } finally {
          clearTimeout(timeoutId);
        }
      };

      let res: Response;
      try {
        res = await attemptLogin();
        if (res.status === 502 || res.status === 504) {
          await new Promise(r => setTimeout(r, 500));
          res = await attemptLogin();
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          setError('Sign-in request timed out. The database may be temporarily busy or at its daily read limit.');
          setIsLoading(false);
          return;
        }
        await new Promise(r => setTimeout(r, 500));
        res = await attemptLogin();
      }

      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error('Invalid authentication server response');
      }

      if (!res.ok) {
        if (data.code === 'USERNAME_NOT_FOUND') {
          setError('Username not found.');
        } else if (data.code === 'EMAIL_NOT_FOUND') {
          setError('Email not found.');
        } else if (data.code === 'INVALID_PASSWORD') {
          setError('Incorrect password.');
        } else if (data.code === 'ROLE_MISMATCH') {
          setError(data.error || (roleMode === 'ADMIN' ? 'This account belongs to a teacher. Select Teacher Login.' : 'This account belongs to an administrator. Select Administrator Login.'));
        } else if (data.code === 'ACCOUNT_PENDING_APPROVAL' || data.isPendingApproval) {
          setError('Your account is awaiting administrator approval.');
        } else if (data.code === 'ACCOUNT_REJECTED') {
          setError('Your teacher registration has been rejected. Contact your administrator.');
        } else if (data.code === 'ACCOUNT_DISABLED') {
          setError('This account has been disabled. Contact your administrator.');
        } else if (data.code === 'CREDENTIAL_MISSING') {
          if (data.canClaimPassword) {
            setClaimAdminUser(data.username || formData.username.trim());
            setClaimPassword('');
            setClaimConfirmPassword('');
            setError('');
          } else {
            setError(data.error || 'No password is set for this account yet. Use Forgot Password to set a new password.');
          }
        } else if (data.code === 'AUTH_DATA_UNAVAILABLE') {
          const msg = data.error || 'Authentication service is temporarily unavailable. Please try again.';
          setDbStatusNotice({ quotaExceeded: Boolean(data.quotaExceeded), message: msg });
          setError(msg);
        } else if (data.code === 'RATE_LIMITED') {
          setError('Too many attempts. Please wait before trying again.');
        } else {
          setError(data.error || 'Invalid credentials.');
        }
        setIsLoading(false);
        return;
      }

      storage.setAuthToken(data.token);
      if (data.customToken) storage.setFirebaseCustomToken(data.customToken);

      if (data.user.role === 'ADMIN') {
        storage.setAdminSession(data.user.id);
      } else {
        storage.setTeacherSession(data.user.id);
      }

      if (data.mustChangePassword && data.user?.role !== 'ADMIN') {
        setMustChangePassUser({ id: data.user.id, role: data.user.role, token: data.token });
        setIsLoading(false);
        return;
      }

      onLogin(data.user.role);
    } catch (e) {
      // Authoritative security: Fail closed on network failure, no offline credential bypass
      setError('Unable to reach the authentication server. Check your internet connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleMandatoryPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mustChangePassUser || !newMandatoryPass || newMandatoryPass.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setIsLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${mustChangePassUser.token}`
        },
        body: JSON.stringify({
          id: mustChangePassUser.id,
          role: mustChangePassUser.role,
          newPassword: newMandatoryPass
        })
      });

      if (res.ok) {
        const targetRole = mustChangePassUser.role;
        setMustChangePassUser(null);
        onLogin(targetRole);
      } else {
        const data = await res.json();
        setError(data.error || 'Failed to change password.');
      }
    } catch (e) {
      setError('Error communicating with server.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleClaimAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimAdminUser) return;
    if (!claimPassword || claimPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (claimPassword !== claimConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/claim-admin-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: claimAdminUser,
          newPassword: claimPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setError(data?.error || 'Could not set administrator password.');
        return;
      }
      storage.setAuthToken(data.token);
      if (data.customToken) storage.setFirebaseCustomToken(data.customToken);
      storage.setAdminSession(data.user.id);
      setClaimAdminUser(null);
      setClaimPassword('');
      setClaimConfirmPassword('');
      onLogin('ADMIN');
    } catch {
      setError('Unable to reach the server. Please check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendPasswordResetCode = async (isResend = false) => {
    const identifier = formData.username.trim();
    if (!identifier) {
      setError('Please enter your username or registered email address.');
      return;
    }
    setIsSendingCode(true);
    setError('');
    try {
      const res = await fetch('/api/auth/forgot-password/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, role: roleMode })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not send password reset code.');
        return;
      }
      setResetTarget({
        accountId: data.accountId,
        role: data.role,
        maskedEmail: data.maskedEmail,
        sender: typeof data.sender === 'string' ? data.sender : undefined
      });
      if (!isResend) {
        setFormData(prev => ({ ...prev, recoveryCode: '' }));
      }
      setRecoveryStep('VERIFY_CODE');
      setResendCooldown(30);
    } catch {
      setError('Unable to reach the reset service. Please try again.');
    } finally {
      setIsSendingCode(false);
    }
  };

  const handleVerifyPasswordResetCode = async () => {
    const cleanCode = formData.recoveryCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Please enter the 6-digit code sent to your email.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/forgot-password/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: formData.username.trim(),
          accountId: resetTarget?.accountId,
          role: resetTarget?.role,
          code: cleanCode
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRecoveringAccount({ id: data.accountId, role: data.role });
        setView('RESET');
        setError('');
      } else {
        setError(data.error || 'Invalid or expired reset code.');
      }
    } catch {
      setError('Unable to contact server. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRecovery = async () => {
    const inputIdentifier = formData.username.trim().toLowerCase();
    const inputCode = formData.recoveryCode.trim().toUpperCase();
    if (!inputIdentifier || !inputCode) {
      setError('Username/Email and recovery code are required.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/recover-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: inputIdentifier, recoveryCode: inputCode })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const resolvedRole: 'TEACHER' | 'ADMIN' = data.role === 'ADMIN' ? 'ADMIN' : 'TEACHER';
        const resolvedId = data.teacherId || data.adminId;
        setRecoveringAccount({ id: resolvedId, role: resolvedRole });
        setView('RESET');
        setError('');
      } else {
        setError(data.error || 'Invalid recovery code or account not found.');
      }
    } catch {
      setError('Unable to contact server. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    const newPass = formData.newPassword.trim();
    const confirmPass = formData.confirmNewPassword.trim();
    if (!newPass || newPass.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (confirmPass && newPass !== confirmPass) {
      setError('Passwords do not match. Please re-enter carefully.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      let res: Response;
      if (recoveryMode === 'EMAIL_CODE' && (resetTarget || recoveringAccount)) {
        res = await fetch('/api/auth/forgot-password/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: formData.username.trim(),
            accountId: resetTarget?.accountId || recoveringAccount?.id,
            role: resetTarget?.role || recoveringAccount?.role,
            code: formData.recoveryCode.trim(),
            newPassword: newPass
          })
        });
      } else {
        if (!recoveringAccount?.id) {
          setError('Recovery session missing. Please verify your code again.');
          setIsLoading(false);
          return;
        }
        res = await fetch('/api/auth/reset-password-recovery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(recoveringAccount.role === 'ADMIN' ? { adminId: recoveringAccount.id } : { teacherId: recoveringAccount.id }),
            recoveryCode: formData.recoveryCode.trim().toUpperCase(),
            newPassword: newPass
          })
        });
      }
      const data = await res.json();
      if (res.ok && data.success) {
        switchView('LOGIN', true);
        setSuccessNotice('Password updated! You can now sign in with your new password.');
      } else {
        setError(data.error || 'Failed to reset password.');
      }
    } catch {
      setError('Unable to contact server. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const copyCode = () => {
      if (recoveryCodeDisplay) {
          navigator.clipboard.writeText(recoveryCodeDisplay);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
      }
  };

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!setupForm.name.trim() || !setupForm.username.trim() || !setupForm.password) {
      setError('Full name, username, and password are required.');
      return;
    }
    if (setupForm.password.length < 8) {
      setError('Administrator password must be at least 8 characters.');
      return;
    }
    if (setupForm.password !== setupForm.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setIsLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('/api/auth/first-run-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          name: setupForm.name.trim(),
          username: setupForm.username.trim().toLowerCase(),
          email: setupForm.email.trim().toLowerCase(),
          password: setupForm.password
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (res.status === 503 || data.code === 'AUTH_DATA_UNAVAILABLE') {
          setNeedsInitialSetup(false);
          setDbStatusNotice({
            quotaExceeded: Boolean(data.quotaExceeded),
            message:
              data.error ||
              'Database is temporarily unavailable or has reached its daily read limit. Existing timetables and accounts are safe.',
          });
        }
        setError(data.error || 'Could not complete initial administrator setup.');
        return;
      }
      if (data.token) storage.setAuthToken(data.token);
      if (data.customToken) storage.setFirebaseCustomToken(data.customToken);
      if (data.user?.id) storage.setAdminSession(data.user.id);
      setNeedsInitialSetup(false);
      onLogin('ADMIN');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setError('Request timed out because the database did not respond. Existing timetables and accounts have not been modified.');
      } else {
        setError('Unable to reach server for initial administrator setup.');
      }
    } finally {
      clearTimeout(timeoutId);
      setIsLoading(false);
    }
  };

  const cleanBackdrop = (
    <div className="pointer-events-none absolute inset-0 bg-[var(--surface-canvas)] bg-studio-grid transition-colors duration-200" />
  );

  if (needsInitialSetup) {
    return (
      <div className="min-h-screen text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 pt-16 sm:p-6 font-teacher-ui relative overflow-hidden">
        {cleanBackdrop}
        <ThemeToggle className="fixed top-4 right-4 z-50" />
        <form onSubmit={handleFirstRunSetup} className="max-w-md w-full studio-bento rounded-3xl p-6 sm:p-9 relative z-10 space-y-4">
          <div className="w-14 h-14 bg-gradient-to-br from-blue-600 to-indigo-600 text-white rounded-2xl flex items-center justify-center mx-auto shadow-md shadow-blue-600/20">
            <ShieldCheck size={28} />
          </div>
          <div className="text-center">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 mb-1">
              One-Time First-Run Setup
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight font-display">
              Create Super Admin
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              No administrator account exists yet for {currentSchool.name}. Create your primary administrator credentials to initialize the workspace.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-red-50/90 dark:bg-red-950/50 text-red-600 dark:text-red-300 text-xs font-semibold rounded-2xl flex items-center gap-2 border border-red-200/80 dark:border-red-800/50">
              <AlertCircle size={15} className="shrink-0" /> <span>{error}</span>
            </div>
          )}

          <div className="space-y-3">
            <input
              className="w-full studio-input rounded-xl py-3 px-4 text-sm font-medium"
              placeholder="Administrator Full Name"
              value={setupForm.name}
              onChange={e => setSetupForm({ ...setupForm, name: e.target.value })}
              required
            />
            <input
              className="w-full studio-input rounded-xl py-3 px-4 text-sm font-medium"
              placeholder="Admin Username (e.g. principal)"
              value={setupForm.username}
              onChange={e => setSetupForm({ ...setupForm, username: e.target.value })}
              required
            />
            <input
              type="email"
              className="w-full studio-input rounded-xl py-3 px-4 text-sm font-medium"
              placeholder="Admin Email (optional)"
              value={setupForm.email}
              onChange={e => setSetupForm({ ...setupForm, email: e.target.value })}
            />
            <input
              type="password"
              className="w-full studio-input rounded-xl py-3 px-4 text-sm font-medium"
              placeholder="Strong Password (min 8 characters)"
              value={setupForm.password}
              onChange={e => setSetupForm({ ...setupForm, password: e.target.value })}
              required
            />
            <input
              type="password"
              className="w-full studio-input rounded-xl py-3 px-4 text-sm font-medium"
              placeholder="Confirm Password"
              value={setupForm.confirmPassword}
              onChange={e => setSetupForm({ ...setupForm, confirmPassword: e.target.value })}
              required
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="studio-btn-primary w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {isLoading ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
            <span>{isLoading ? 'Creating Super Admin...' : 'Initialize Workspace & Sign In'}</span>
          </button>
        </form>
      </div>
    );
  }

  // --- COMPONENT: Anti-Imposter Verification Pending State ---
  if (pendingVerification) {
    return (
      <div className="min-h-screen text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 pt-16 sm:p-6 font-teacher-ui relative overflow-hidden">
        {cleanBackdrop}
        <ThemeToggle className="fixed top-4 right-4 z-50" />
        <div className="max-w-md w-full studio-bento rounded-3xl p-5 sm:p-8 md:p-9 text-center relative z-10">
          
          <div className="w-14 h-14 bg-gradient-to-br from-blue-600 to-indigo-600 text-white rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-md shadow-blue-600/20 ring-1 ring-inset ring-white/20">
            <ShieldCheck size={28} />
          </div>

          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 mb-2">
            <Clock size={12} /> Approval Pending · Faculty Verification
          </p>

          <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white mb-2 tracking-tight font-display">Registration Received</h2>
          
          <p className="text-slate-600 dark:text-slate-300 text-xs mb-6 leading-relaxed">
            Welcome, <strong className="text-slate-900 dark:text-white font-bold">{pendingVerification.name}</strong>. To safeguard <strong className="text-blue-600 dark:text-blue-400 font-bold">{pendingVerification.schoolName}</strong>, your faculty account awaits administrator approval before first sign-in.
          </p>

          <div className="studio-inset p-4 rounded-2xl text-left mb-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-700 dark:text-blue-300">
              <ShieldCheck size={14} className="text-blue-600 dark:text-blue-400" /> Alert Sent to School Admin
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your school administrator has been notified to confirm your account. You will be signed in automatically upon approval.
            </p>
          </div>

          {pendingVerification.email && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex items-center justify-center gap-1.5 mb-5">
              <CheckCircle size={14} /> Verified Email · <span className="font-mono">{pendingVerification.email}</span>
            </p>
          )}

          <div className="studio-inset p-4 rounded-2xl mb-6 text-left">
            <div className="flex items-center gap-2 mb-1 text-slate-700 dark:text-slate-300 font-bold text-[11px] uppercase tracking-wider">
              <ShieldCheck size={14} className="text-blue-600 dark:text-blue-400" />
              <span>Account Security</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Your credentials are encrypted on the server and recovery keys are safely held by school administration.
            </p>
          </div>

          <div className="space-y-2.5">
            <button 
              type="button"
              onClick={async () => {
                setIsLoading(true);
                setError('');
                try {
                  const params = new URLSearchParams();
                  if (pendingVerification.teacherId) params.set('teacherId', pendingVerification.teacherId);
                  if (pendingVerification.username) params.set('username', pendingVerification.username);
                  const res = await fetch(`/api/auth/approval-status?${params.toString()}`);
                  if (res.ok) {
                    const data = await res.json();
                    if (data.status === 'APPROVED') {
                      await storage.fetchLatestFromApi(true).catch(() => {});
                      const t = storage.getTeachers().find(x => x.username === pendingVerification.username || (pendingVerification.teacherId && x.id === pendingVerification.teacherId));
                      storage.setTeacherSession(t?.id || pendingVerification.teacherId || null);
                      onLogin('TEACHER');
                      return;
                    }
                    if (data.status === 'REJECTED' || data.status === 'NOT_FOUND') {
                      setPendingVerification(null);
                      setError(data.status === 'REJECTED'
                        ? `Registration denied by school administration${data.rejectionReason ? `: ${data.rejectionReason}` : '.'}`
                        : 'Registration rejected and removed by school administration.');
                      switchView('LOGIN');
                      return;
                    }
                  }
                } catch {} finally {
                  setIsLoading(false);
                }
                setError('Your account is still awaiting school admin verification. Please notify your administrator to approve your staff account.');
              }} 
              disabled={isLoading}
              className="studio-btn-primary w-full disabled:opacity-50 py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              {isLoading ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
              Check Approval Status
            </button>
            <button 
              type="button"
              onClick={() => {
                setPendingVerification(null);
                switchView('LOGIN');
              }} 
              className="w-full py-2.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold transition cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- COMPONENT: Success State (Code hidden from teachers) ---
  if (recoveryCodeDisplay) {
      return (
          <div className="min-h-screen flex items-center justify-center p-4 pt-16 sm:p-6 font-teacher-ui relative overflow-hidden">
              {cleanBackdrop}
              <ThemeToggle className="fixed top-4 right-4 z-50" />
              <div className="max-w-md w-full studio-bento rounded-3xl p-6 sm:p-10 text-center relative z-10">
                  <div className="w-14 h-14 bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-2xl flex items-center justify-center mx-auto mb-5 shadow-md shadow-emerald-600/20">
                      <CheckCircle size={28} />
                  </div>
                  <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white mb-2.5 tracking-tight font-display">Account Ready</h2>
                  <p className="text-slate-600 dark:text-slate-300 text-sm mb-8 leading-relaxed">
                      Your faculty account has been registered and your timetable portal is ready.
                  </p>
                  
                  <button 
                    onClick={() => {
                      setRecoveryCodeDisplay(null);
                      if (storage.getLoggedInTeacherId()) {
                        onLogin('TEACHER');
                      } else {
                        switchView('LOGIN');
                      }
                    }} 
                    className="studio-btn-primary w-full py-3.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                  >
                      Go to Dashboard <ArrowRight size={17} />
                  </button>
              </div>
          </div>
      );
  }

  // --- COMPONENT: Main Auth Layout ---
  return (
    <div className="min-h-screen flex items-center justify-center p-3.5 pt-16 sm:p-6 font-teacher-ui relative overflow-hidden">
      {cleanBackdrop}
      <ThemeToggle className="fixed top-4 right-4 z-50" />

      <div className="studio-bento w-full max-w-[1040px] rounded-2xl sm:rounded-3xl flex overflow-hidden relative z-10">
          
          {/* LEFT: FORM PANE */}
          <div className="w-full md:w-[47%] border-b md:border-b-0 md:border-r border-slate-200/75 dark:border-white/10 p-5 sm:p-9 md:p-10 flex flex-col justify-center relative">
              
              {/* School Header Badge (5-tap opens Developer Console on mobile) */}
              <div className="flex items-center justify-between pb-4 mb-5 border-b border-slate-200/75 dark:border-white/10">
                <div
                  onClick={handleDevTap}
                  className="flex items-center gap-3 min-w-0 select-none"
                >
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600/12 to-indigo-600/15 dark:from-blue-500/20 dark:to-indigo-500/20 text-blue-600 dark:text-blue-400 border border-blue-200/70 dark:border-blue-500/25 flex items-center justify-center shrink-0">
                    <School size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">Official Academy Portal</div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">{currentSchool.name}</div>
                  </div>
                </div>
              </div>

              {/* Contextual Back Action for Non-Login Auth Views */}
              {view !== 'LOGIN' && view !== 'ABOUT' && (
                  <button 
                      type="button"
                      onClick={() => {
                        if (view === 'SIGNUP' && signupStep === 'VERIFY_CODE') {
                          setSignupStep('DETAILS');
                          setError('');
                        } else if (view === 'RECOVERY' && recoveryMode === 'EMAIL_CODE' && recoveryStep === 'VERIFY_CODE') {
                          setRecoveryStep('REQUEST');
                          setError('');
                        } else if (view === 'RESET') {
                          setView('RECOVERY');
                          setError('');
                        } else {
                          switchView('LOGIN');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white mb-3 w-fit py-1 px-2.5 -ml-2 rounded-xl hover:bg-slate-100/80 dark:hover:bg-slate-800/80 transition cursor-pointer"
                  >
                      <ArrowLeft size={15}/>
                      <span>
                        {view === 'SIGNUP' && signupStep === 'VERIFY_CODE'
                          ? 'Back to Details'
                          : view === 'RECOVERY' && recoveryMode === 'EMAIL_CODE' && recoveryStep === 'VERIFY_CODE'
                            ? 'Change Email / Username'
                            : view === 'RESET'
                              ? 'Back to Verification'
                              : 'Back to Sign In'}
                      </span>
                  </button>
              )}
              
              {view === 'ABOUT' ? (
                  <div className="animate-in slide-in-from-left-8 fade-in duration-300">
                      <button
                          type="button"
                          onClick={() => switchView('LOGIN')}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white mb-5 py-1 px-2.5 -ml-2 rounded-xl hover:bg-slate-100/80 dark:hover:bg-slate-800/80 transition cursor-pointer"
                        >
                          <ArrowLeft size={16}/>
                          <span>Back to Sign In</span>
                        </button>
                        <div className="flex items-center gap-3 text-slate-900 dark:text-white mb-5">
                           <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-2xl flex items-center justify-center text-white shadow-md shadow-blue-600/20">
                               <LayoutGrid size={19} />
                           </div>
                           <span className="font-extrabold text-xl tracking-tight font-display">Pentric</span>
                       </div>
                       <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white mb-3 tracking-tight font-display">System Architecture</h1>
                       <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 mb-4 leading-relaxed">
                           <p>
                               Pentric is an academic timetable workspace crafted by PBFA INNOVATIONS AND TECHNOLOGY (<a href="https://pbfa.netlify.app" target="_blank" rel="noopener noreferrer" className="underline font-bold text-blue-600 dark:text-blue-400 hover:text-blue-700">pbfa.netlify.app</a>) to streamline institutional scheduling.
                           </p>
                           <ul className="space-y-2.5 text-xs font-medium">
                               <li className="flex items-center gap-3"><div className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"></div>Conflict-free automated &amp; manual timetable scheduling</li>
                               <li className="flex items-center gap-3"><div className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"></div>Role-based school administration &amp; approvals</li>
                               <li className="flex items-center gap-3"><div className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"></div>Real-time multi-device staff synchronization</li>
                           </ul>
                           <div className="studio-inset p-4 rounded-2xl text-xs space-y-2">
                               <div className="flex justify-between">
                                   <span className="font-semibold text-slate-600 dark:text-slate-400">Release</span>
                                   <span className="font-mono-num text-blue-600 dark:text-blue-400 font-bold">{CURRENT_VERSION_NAME} {CURRENT_APP_VERSION} · Stable</span>
                               </div>
                               <div className="flex justify-between">
                                   <span className="font-semibold text-slate-600 dark:text-slate-400">Workspace</span>
                                   <span className="font-semibold text-slate-800 dark:text-slate-200">{currentSchool.code || 'OTA'}</span>
                               </div>
                           </div>
                       </div>
                   </div>
               ) : (
                   <div>
                     <div className="mb-6">
                         <div className="flex items-center gap-2.5 text-slate-900 dark:text-white mb-4">
                             <div className="w-9 h-9 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center text-white shadow-md shadow-blue-600/20 ring-1 ring-inset ring-white/20">
                                 <LayoutGrid size={18} />
                             </div>
                             <span className="font-extrabold text-lg tracking-tight text-slate-900 dark:text-white font-display">Pentric</span>
                         </div>

                         <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-1.5 tracking-tight leading-tight font-display">
                             {view === 'LOGIN'
                               ? 'Welcome Back'
                               : view === 'SIGNUP'
                                 ? (signupStep === 'VERIFY_CODE' ? 'Verify Email' : 'Join Faculty')
                                 : view === 'RECOVERY'
                                   ? (recoveryMode === 'EMAIL_CODE'
                                       ? (recoveryStep === 'VERIFY_CODE' ? 'Enter Reset Code' : 'Forgot Password')
                                       : 'Admin Recovery Key')
                                   : 'Set New Password'}
                         </h1>
                         <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm font-medium">
                             {view === 'LOGIN'
                               ? 'Sign in with your school credentials to continue.'
                               : view === 'SIGNUP'
                                 ? (signupStep === 'VERIFY_CODE' ? 'Enter the 6-digit verification code sent to your inbox.' : 'Create an account to join the teaching faculty.')
                                 : view === 'RECOVERY'
                                   ? (recoveryMode === 'EMAIL_CODE'
                                       ? (recoveryStep === 'VERIFY_CODE'
                                           ? 'Enter the 6-digit password reset code sent to your email.'
                                           : 'Enter your username or email to receive a 6-digit password reset code.')
                                       : 'Enter your username and administrator-issued recovery key.')
                                   : 'Choose a strong new password for your account.'}
                         </p>
                     </div>

                     {/* ROLE SWITCHER */}
                     {view === 'LOGIN' && (
                         <div className="studio-segmented mb-5 flex w-full">
                             <button 
                                 type="button"
                                 onClick={() => setRoleMode('TEACHER')}
                                 className={`w-1/2 py-2 text-xs font-bold transition-all rounded-lg focus-visible:outline-none cursor-pointer ${
                                   roleMode === 'TEACHER'
                                     ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs ring-1 ring-slate-200/80 dark:ring-white/10'
                                     : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                 }`}
                             >
                                 Faculty
                             </button>
                             <button 
                                 type="button"
                                 onClick={() => setRoleMode('ADMIN')}
                                 className={`w-1/2 py-2 text-xs font-bold transition-all rounded-lg focus-visible:outline-none cursor-pointer ${
                                   roleMode === 'ADMIN'
                                     ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs ring-1 ring-slate-200/80 dark:ring-white/10'
                                     : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                 }`}
                             >
                                 Admin Portal
                             </button>
                         </div>
                     )}

                     {successNotice && view === 'LOGIN' && (
                         <div className="mb-5 p-3.5 bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold rounded-2xl flex items-center gap-2.5 border border-emerald-200/80 dark:border-emerald-800/50">
                             <CheckCircle size={16} className="shrink-0" /> <span>{successNotice}</span>
                         </div>
                     )}

                     {dbStatusNotice && view === 'LOGIN' && (
                         <div className="mb-5 p-3.5 bg-amber-50/90 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-semibold rounded-2xl flex items-start gap-2.5 border border-amber-300/80 dark:border-amber-700/60">
                             <AlertCircle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                             <div className="space-y-0.5">
                                 <p className="font-bold">
                                     {dbStatusNotice.quotaExceeded ? 'Database Read Limit Reached' : 'Database Temporarily Unavailable'}
                                 </p>
                                 <p className="font-medium leading-relaxed opacity-90">{dbStatusNotice.message}</p>
                             </div>
                         </div>
                     )}

                     {error && (
                         <div className="mb-5 p-3.5 bg-red-50/90 dark:bg-red-950/50 text-red-600 dark:text-red-300 text-xs font-semibold rounded-2xl flex items-center gap-2.5 border border-red-200/80 dark:border-red-800/50">
                             <AlertCircle size={16} className="shrink-0" /> <span>{error}</span>
                         </div>
                     )}

                     {/* SIGNUP STEP 2: 6-DIGIT VERIFICATION CODE */}
                     {view === 'SIGNUP' && signupStep === 'VERIFY_CODE' ? (
                         <form
                             onSubmit={e => { e.preventDefault(); handleSignup(); }}
                             className="space-y-4"
                         >
                             <div className="studio-inset p-4 rounded-2xl text-center">
                                 <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center mx-auto mb-2.5 shadow-sm shadow-blue-600/20">
                                     <Mail size={19} />
                                 </div>
                                 <h3 className="font-bold text-slate-900 dark:text-white text-sm">Check Your Inbox</h3>
                                 <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 max-w-sm mx-auto leading-relaxed">
                                     A 6-digit verification code was sent to <strong className="text-blue-600 dark:text-blue-400 font-bold">{formData.email}</strong>{dispatchSender ? <> from <strong className="text-slate-800 dark:text-slate-200 font-mono">{dispatchSender}</strong></> : null}.
                                 </p>
                                 <div className="flex items-center justify-center gap-3 mt-3">
                                     {formData.email.toLowerCase().includes('@gmail.com') && (
                                         <a
                                             href="https://mail.google.com"
                                             target="_blank"
                                             rel="noopener noreferrer"
                                             className="studio-btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-blue-700 dark:text-blue-300 text-xs rounded-xl"
                                         >
                                             <Mail size={13} /> Open Gmail
                                         </a>
                                     )}
                                     <button
                                         type="button"
                                         onClick={() => { setSignupStep('DETAILS'); setError(''); }}
                                         className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold underline cursor-pointer"
                                     >
                                         Change email address
                                     </button>
                                 </div>
                             </div>

                             <div className="relative group">
                                 <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2 uppercase tracking-wider text-center">
                                     Enter 6-Digit Code
                                 </label>
                                 <input 
                                     type="text"
                                     name="manual_otp_code"
                                     autoComplete="off"
                                     inputMode="numeric"
                                     autoFocus
                                     maxLength={6}
                                     placeholder="000000"
                                     className="w-full studio-input rounded-2xl py-3.5 text-center font-mono-num font-black text-2xl sm:text-3xl tracking-[0.25em] sm:tracking-[0.4em]"
                                     value={verificationCode}
                                     onChange={e => {
                                         const val = e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 6);
                                         setVerificationCode(val);
                                         if (error) setError('');
                                     }}
                                 />
                             </div>

                             <div className="flex items-center justify-between gap-2 flex-wrap text-xs pt-1 px-1">
                                 <span className="text-slate-500 dark:text-slate-400 font-medium">Didn&apos;t receive the code?</span>
                                 <button
                                     type="button"
                                     onClick={() => handleSendVerificationCode(true)}
                                     disabled={resendCooldown > 0 || isSendingCode}
                                     className="text-blue-600 dark:text-blue-400 font-bold hover:text-blue-800 dark:hover:text-blue-300 disabled:text-slate-400 dark:disabled:text-slate-600 disabled:cursor-not-allowed flex items-center gap-1.5 transition cursor-pointer"
                                 >
                                     <RefreshCw size={13} className={isSendingCode ? 'animate-spin' : ''} />
                                     {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
                                 </button>
                             </div>

                             <button 
                                 type="submit"
                                 disabled={isLoading || verificationCode.trim().length !== 6}
                                 className="studio-btn-primary w-full mt-2 py-3.5 rounded-xl text-sm flex items-center justify-between gap-3 text-left px-4 sm:px-5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                             >
                                 <span>{isLoading ? 'Verifying & Creating Account...' : 'Verify Code & Complete Registration'}</span>
                                 <div className="w-7 h-7 bg-white/15 rounded-lg flex items-center justify-center shrink-0">
                                     {isLoading ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                                 </div>
                             </button>
                         </form>
                     ) : view === 'RECOVERY' && recoveryMode === 'EMAIL_CODE' && recoveryStep === 'VERIFY_CODE' ? (
                         /* FORGOT PASSWORD STEP 2: 6-DIGIT EMAIL RESET CODE VERIFICATION */
                         <form
                             onSubmit={e => { e.preventDefault(); handleVerifyPasswordResetCode(); }}
                             className="space-y-4"
                         >
                             <div className="studio-inset p-4 rounded-2xl text-center">
                                 <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center mx-auto mb-2.5 shadow-sm">
                                     <Mail size={19} />
                                 </div>
                                 <h3 className="font-bold text-slate-900 dark:text-white text-sm">Check Your Inbox</h3>
                                 <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 max-w-sm mx-auto leading-relaxed">
                                     A 6-digit password reset code was sent to <strong className="text-blue-600 dark:text-blue-400 font-bold">{resetTarget?.maskedEmail || 'your registered email'}</strong>{resetTarget?.sender ? <> from <strong className="text-slate-800 dark:text-slate-200 font-mono">{resetTarget.sender}</strong></> : null}.
                                 </p>
                                 <div className="flex items-center justify-center gap-3 mt-3">
                                     {(resetTarget?.maskedEmail?.includes('@gmail.com') || formData.username.toLowerCase().includes('@gmail.com')) && (
                                         <a
                                             href="https://mail.google.com"
                                             target="_blank"
                                             rel="noopener noreferrer"
                                             className="studio-btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-blue-700 dark:text-blue-300 text-xs rounded-xl"
                                         >
                                             <Mail size={13} /> Open Gmail
                                         </a>
                                     )}
                                     <button
                                         type="button"
                                         onClick={() => { setRecoveryStep('REQUEST'); setError(''); }}
                                         className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold underline cursor-pointer"
                                     >
                                         Try another account
                                     </button>
                                 </div>
                             </div>

                             <div className="relative group">
                                 <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2 uppercase tracking-wider text-center">
                                     Enter 6-Digit Reset Code
                                 </label>
                                 <input
                                     type="text"
                                     name="password_reset_otp"
                                     autoComplete="one-time-code"
                                     inputMode="numeric"
                                     autoFocus
                                     maxLength={6}
                                     placeholder="000000"
                                     className="w-full studio-input rounded-2xl py-3.5 text-center font-mono-num font-black text-2xl sm:text-3xl tracking-[0.25em] sm:tracking-[0.4em]"
                                     value={formData.recoveryCode}
                                     onChange={e => {
                                         const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                                         setFormData(prev => ({ ...prev, recoveryCode: val }));
                                         if (error) setError('');
                                     }}
                                 />
                             </div>

                             <div className="flex items-center justify-between gap-2 flex-wrap text-xs pt-1 px-1">
                                 <span className="text-slate-500 dark:text-slate-400 font-medium">Didn&apos;t receive the reset code?</span>
                                 <button
                                     type="button"
                                     onClick={() => handleSendPasswordResetCode(true)}
                                     disabled={resendCooldown > 0 || isSendingCode}
                                     className="text-blue-600 dark:text-blue-400 font-bold hover:text-blue-800 dark:hover:text-blue-300 disabled:text-slate-400 dark:disabled:text-slate-600 disabled:cursor-not-allowed flex items-center gap-1.5 transition cursor-pointer"
                                 >
                                     <RefreshCw size={13} className={isSendingCode ? 'animate-spin' : ''} />
                                     {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
                                 </button>
                             </div>

                             <button
                                 type="submit"
                                 disabled={isLoading || formData.recoveryCode.trim().length !== 6}
                                 className="studio-btn-primary w-full mt-2 py-3.5 rounded-xl text-sm flex items-center justify-between gap-3 text-left px-4 sm:px-5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                             >
                                 <span>{isLoading ? 'Verifying Reset Code...' : 'Verify Reset Code'}</span>
                                 <div className="w-7 h-7 bg-white/15 rounded-lg flex items-center justify-center shrink-0">
                                     {isLoading ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                                 </div>
                             </button>
                         </form>
                     ) : (
                         /* STANDARD INPUTS FOR LOGIN, SIGNUP DETAILS, RECOVERY REQUEST/ADMIN_KEY & RESET */
                         <form
                             onSubmit={e => {
                                 e.preventDefault();
                                 if (view === 'SIGNUP') {
                                     handleSendVerificationCode();
                                 } else if (view === 'RECOVERY') {
                                     if (recoveryMode === 'EMAIL_CODE') {
                                         handleSendPasswordResetCode();
                                     } else {
                                         handleRecovery();
                                     }
                                 } else if (view === 'RESET') {
                                     handlePasswordReset();
                                 } else {
                                     handleLogin();
                                 }
                             }}
                         >
                             <div className="space-y-3.5">
                                 {view === 'SIGNUP' && (
                                     <>
                                         <div className="relative group">
                                             <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><User size={17} /></div>
                                             <input 
                                                 className="w-full studio-input rounded-xl py-3.5 pl-11 pr-4 text-sm font-medium"
                                                 placeholder="Full Name"
                                                 value={formData.name}
                                                 onChange={e => setFormData({...formData, name: e.target.value})}
                                             />
                                         </div>
                                         <div className="relative group">
                                             <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><Mail size={17} /></div>
                                             <input 
                                                 type="email"
                                                 className="w-full studio-input rounded-xl py-3.5 pl-11 pr-4 text-sm font-medium"
                                                 placeholder="Email Address (e.g. staff@school.edu)"
                                                 value={formData.email}
                                                 onChange={e => setFormData({...formData, email: e.target.value})}
                                             />
                                         </div>
                                     </>
                                 )}

                                 {view !== 'RESET' && (
                                     <div className="relative group">
                                         <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><User size={17} /></div>
                                         <input 
                                             autoComplete="username"
                                             className="w-full studio-input rounded-xl py-3.5 pl-11 pr-4 text-sm font-medium"
                                             placeholder={
                                               view === 'RECOVERY'
                                                 ? 'Username or Registered Email'
                                                 : view === 'LOGIN' && roleMode === 'ADMIN'
                                                   ? 'Admin Username or Email'
                                                   : 'Username or Email'
                                             }
                                             value={formData.username}
                                             onChange={e => setFormData({...formData, username: e.target.value})}
                                         />
                                     </div>
                                 )}

                                 {view === 'RECOVERY' && recoveryMode === 'ADMIN_KEY' && (
                                     <div className="relative group">
                                         <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><Key size={17} /></div>
                                         <input 
                                             className="w-full studio-input rounded-xl py-3.5 pl-11 pr-4 text-sm font-mono uppercase tracking-wider"
                                             placeholder="ADMIN RECOVERY KEY (E.G. A1B2C3D4)"
                                             value={formData.recoveryCode}
                                             onChange={e => setFormData({...formData, recoveryCode: e.target.value.toUpperCase()})}
                                         />
                                     </div>
                                 )}

                                 {(view === 'LOGIN' || view === 'SIGNUP') && (
                                     <div className="relative group">
                                         <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><Lock size={17} /></div>
                                         <input 
                                             type={showPass ? "text" : "password"}
                                             autoComplete={view === 'LOGIN' ? 'current-password' : 'new-password'}
                                             className="w-full studio-input rounded-xl py-3.5 pl-11 pr-11 text-sm font-medium"
                                             placeholder="Password"
                                             value={formData.password}
                                             onChange={e => setFormData({...formData, password: e.target.value})}
                                         />
                                         <button
                                             type="button"
                                             aria-label={showPass ? 'Hide password' : 'Show password'}
                                             onClick={() => setShowPass(!showPass)}
                                             className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-lg transition cursor-pointer"
                                         >
                                             {showPass ? <EyeOff size={17}/> : <Eye size={17}/>}
                                         </button>
                                     </div>
                                 )}

                                 {view === 'RESET' && (
                                     <>
                                         <div className="relative group">
                                             <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><Lock size={17} /></div>
                                             <input 
                                                 type={showPass ? "text" : "password"}
                                                 autoComplete="new-password"
                                                 className="w-full studio-input rounded-xl py-3.5 pl-11 pr-11 text-sm font-medium"
                                                 placeholder="New Password (min 6 characters)"
                                                 value={formData.newPassword}
                                                 onChange={e => setFormData({...formData, newPassword: e.target.value})}
                                             />
                                             <button
                                                 type="button"
                                                 aria-label={showPass ? 'Hide password' : 'Show password'}
                                                 onClick={() => setShowPass(!showPass)}
                                                 className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-lg transition cursor-pointer"
                                             >
                                                 {showPass ? <EyeOff size={17}/> : <Eye size={17}/>}
                                             </button>
                                         </div>
                                         <div className="relative group">
                                             <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 dark:group-focus-within:text-blue-400 transition-colors pointer-events-none"><CheckCircle size={17} /></div>
                                             <input 
                                                 type={showPass ? "text" : "password"}
                                                 autoComplete="new-password"
                                                 className="w-full studio-input rounded-xl py-3.5 pl-11 pr-4 text-sm font-medium"
                                                 placeholder="Confirm New Password"
                                                 value={formData.confirmNewPassword}
                                                 onChange={e => setFormData({...formData, confirmNewPassword: e.target.value})}
                                             />
                                         </div>
                                     </>
                                 )}

                                 {view === 'SIGNUP' && (
                                     <div className="studio-inset p-3.5 rounded-2xl flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                                         <ShieldCheck size={16} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                                         <div>
                                             <span className="font-bold text-slate-900 dark:text-white">Email Verification:</span> A 6-digit code will be sent to confirm your faculty email address.
                                         </div>
                                     </div>
                                 )}

                                 {view === 'RECOVERY' && recoveryMode === 'EMAIL_CODE' && (
                                     <div className="studio-inset p-3.5 rounded-2xl flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                                         <Mail size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                                         <div>
                                             <span className="font-bold text-slate-900 dark:text-white">6-Digit Reset Code:</span> We&apos;ll email a one-time verification code to your registered address.
                                         </div>
                                     </div>
                                 )}
                             </div>

                             <button 
                                 type="submit"
                                 disabled={isLoading || isSendingCode}
                                 className="studio-btn-primary w-full mt-5 py-3.5 rounded-xl text-sm flex items-center justify-between gap-3 text-left px-4 sm:px-5 disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
                             >
                                 <span>
                                     {isSendingCode
                                       ? 'Sending 6-Digit Code...'
                                       : isLoading
                                         ? (view === 'LOGIN' ? 'Signing In...' : 'Processing...')
                                         : (view === 'LOGIN'
                                             ? 'Sign In'
                                             : view === 'SIGNUP'
                                               ? 'Send 6-Digit Code'
                                               : view === 'RECOVERY'
                                                 ? (recoveryMode === 'EMAIL_CODE' ? 'Send 6-Digit Reset Code' : 'Verify Recovery Key')
                                                 : 'Update Password')}
                                 </span>
                                 <div className="w-7 h-7 bg-white/15 rounded-lg flex items-center justify-center shrink-0">
                                     {(isLoading || isSendingCode) ? <Loader2 size={15} className="animate-spin" /> : <ChevronRight size={16} />}
                                 </div>
                             </button>
                         </form>
                     )}

                     <div className="mt-5 text-center space-y-3.5">
                         {view === 'RECOVERY' && (
                             <div className="flex justify-center items-center text-xs font-medium">
                                 <button
                                     type="button"
                                     onClick={() => {
                                         setRecoveryMode(prev => prev === 'EMAIL_CODE' ? 'ADMIN_KEY' : 'EMAIL_CODE');
                                         setRecoveryStep('REQUEST');
                                         setError('');
                                         setFormData(prev => ({ ...prev, recoveryCode: '' }));
                                     }}
                                     className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-bold hover:underline underline-offset-4 cursor-pointer"
                                 >
                                     {recoveryMode === 'EMAIL_CODE'
                                       ? 'Have an administrator recovery key instead?'
                                       : 'Send a 6-digit reset code to email instead'}
                                 </button>
                             </div>
                         )}
                         {view === 'SIGNUP' && (
                             <div className="flex justify-center items-center text-xs font-medium">
                                 <span className="text-slate-500 dark:text-slate-400 mr-1.5">Already have an account?</span>
                                 <button type="button" onClick={() => switchView('LOGIN')} className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-bold hover:underline decoration-2 underline-offset-4 cursor-pointer">Sign In</button>
                             </div>
                         )}
                         {view === 'LOGIN' && (
                             <>
                                 <div className="flex justify-between items-center text-xs font-medium px-0.5">
                                     <button type="button" onClick={() => switchView('SIGNUP')} className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-semibold hover:underline decoration-2 underline-offset-4 transition-colors cursor-pointer">Create Account</button>
                                     <button type="button" onClick={() => switchView('RECOVERY', true)} className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer">Forgot Password?</button>
                                 </div>
                                 <div className="pt-3.5 border-t border-slate-200/75 dark:border-white/10 flex flex-col gap-2.5">
                                      {onSelectPublicView && (
                                        <button 
                                          type="button"
                                          onClick={onSelectPublicView}
                                          className="studio-btn-ghost w-full py-2.5 px-4 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                                        >
                                          <GraduationCap size={15} className="text-blue-600 dark:text-blue-400" /> View my class timetable (Students / Parents)
                                        </button>
                                      )}
                                      <button type="button" onClick={() => switchView('ABOUT')} className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center gap-1.5 mx-auto py-1 transition-colors cursor-pointer">
                                          <Info size={13}/> System Architecture
                                      </button>
                                 </div>
                             </>
                         )}
                     </div>
                   </div>
               )}
           </div>

          {/* RIGHT: ARCHITECTURAL BENTO SHOWCASE (Desktop) */}
          <div className="hidden md:flex w-[53%] bg-gradient-to-br from-[#070d1f] via-[#0e1a3a] to-[#1a1847] text-white p-10 flex-col justify-between relative overflow-hidden">
              <div className="pointer-events-none absolute -top-28 -right-20 w-80 h-80 rounded-full bg-sky-400/15 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-24 -left-20 w-72 h-72 rounded-full bg-indigo-500/20 blur-3xl" />
              <div
                className="pointer-events-none absolute inset-0 opacity-20"
                style={{
                  backgroundImage: 'radial-gradient(rgba(148,163,184,0.35) 1px, transparent 1px)',
                  backgroundSize: '24px 24px'
                }}
              />

              <div className="relative z-10">
                  <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-sky-300 mb-3">
                      {roleMode === 'ADMIN' ? <ShieldCheck size={13} /> : <GraduationCap size={13} />}
                      <span>{roleMode === 'ADMIN' ? 'Administration Command' : 'Faculty Workspace'} · {currentSchool.code || 'OTA'}</span>
                  </p>

                  <h2 className="text-3xl font-extrabold text-white mb-2.5 leading-tight tracking-tight text-balance font-display">
                      {roleMode === 'ADMIN' ? 'Master Academic Scheduling' : 'Precision Daily Teaching'}
                  </h2>
                  <p className="text-slate-300/85 text-xs sm:text-sm leading-relaxed max-w-md">
                      {roleMode === 'ADMIN' 
                        ? 'Draft clash-free school timetables automatically or by hand, verify faculty accounts, and publish across every campus device.' 
                        : 'View your personal teaching grid, inspect room allocations, and coordinate schedule swaps seamlessly.'}
                  </p>
              </div>

              {/* Architectural Mini Bento Matrix Preview */}
              <div className="relative z-10 my-6 rounded-2xl bg-white/[0.06] border border-white/12 p-4 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-300/80 mb-3">
                      <span>{roleMode === 'ADMIN' ? 'Constraint Solver · 38 Teaching Slots' : 'Weekly Faculty Grid · Live Sync'}</span>
                      <span className="font-mono-num text-emerald-300">0 Clashes</span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-[11px]">
                      <div className="rounded-xl bg-blue-500/20 border border-blue-400/25 p-2.5">
                          <div className="font-mono-num text-[10px] text-sky-200/80">P1 · 08:00</div>
                          <div className="font-bold text-white truncate mt-0.5">Mathematics</div>
                          <div className="text-[10px] text-blue-200/75 truncate">SS2 Science</div>
                      </div>
                      <div className="rounded-xl bg-indigo-500/20 border border-indigo-400/25 p-2.5">
                          <div className="font-mono-num text-[10px] text-indigo-200/80">P2 · 08:45</div>
                          <div className="font-bold text-white truncate mt-0.5">Physics Lab</div>
                          <div className="text-[10px] text-indigo-200/75 truncate">SS3 A</div>
                      </div>
                      <div className="rounded-xl bg-emerald-500/20 border border-emerald-400/25 p-2.5">
                          <div className="font-mono-num text-[10px] text-emerald-200/80">P3 · 09:30</div>
                          <div className="font-bold text-white truncate mt-0.5">Chemistry</div>
                          <div className="text-[10px] text-emerald-200/75 truncate">SS1 B</div>
                      </div>
                      <div className="rounded-xl bg-white/[0.06] border border-white/10 p-2.5">
                          <div className="font-mono-num text-[10px] text-slate-300/70">P4 · 10:30</div>
                          <div className="font-bold text-slate-200 truncate mt-0.5">Preparation</div>
                          <div className="text-[10px] text-slate-400 truncate">Staff Room</div>
                      </div>
                  </div>
              </div>

              <div className="space-y-2.5 relative z-10">
                  <div className="p-3.5 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center gap-3.5 backdrop-blur-xs">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-500/80 to-sky-500/80 text-white flex items-center justify-center shrink-0">
                          <Calendar size={15} />
                      </div>
                      <div className="min-w-0">
                          <div className="text-xs font-bold text-white">
                              {roleMode === 'ADMIN' ? 'Auto & Manual Timetable Builders' : 'Organized Weekly View'}
                          </div>
                          <div className="text-[11px] text-slate-300/80 truncate">
                              {roleMode === 'ADMIN' ? 'Solver optimization paired with real-time manual clash guard.' : 'Every class, room, and period clearly structured.'}
                          </div>
                      </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center gap-3.5 backdrop-blur-xs">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500/80 to-teal-500/80 text-white flex items-center justify-center shrink-0">
                          <Users size={15} />
                      </div>
                      <div className="min-w-0">
                          <div className="text-xs font-bold text-white">
                              {roleMode === 'ADMIN' ? 'Verified Faculty Governance' : 'Instant Multi-Device Sync'}
                          </div>
                          <div className="text-[11px] text-slate-300/80 truncate">
                              {roleMode === 'ADMIN' ? 'Approve staff accounts and track workload coverage.' : `Dedicated isolated workspace for ${currentSchool.name}.`}
                          </div>
                      </div>
                  </div>
              </div>
          </div>

      </div>

      {/* Mandatory Password Change Modal */}
      {mustChangePassUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <form onSubmit={handleMandatoryPasswordChange} className="studio-popover rounded-3xl p-8 max-w-md w-full text-slate-900 dark:text-slate-100">
            <div className="w-12 h-12 bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center mb-4">
              <Key size={22} />
            </div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mb-2 tracking-tight font-display">Password Update Required</h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs mb-6 leading-relaxed">
              You are signed in with temporary default credentials. Please choose a personal password to secure your portal.
            </p>

            {error && (
              <div className="mb-4 p-3 bg-red-50/90 dark:bg-red-950/50 border border-red-200/80 dark:border-red-800/50 text-red-600 dark:text-red-300 text-xs font-bold rounded-2xl flex items-center gap-2">
                <AlertCircle size={15} /> {error}
              </div>
            )}

            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">New Password</label>
                <input
                  type="password"
                  value={newMandatoryPass}
                  onChange={e => setNewMandatoryPass(e.target.value)}
                  className="w-full studio-input rounded-xl p-3 text-sm font-medium"
                  placeholder="At least 6 characters"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="studio-btn-primary w-full py-3.5 rounded-xl text-sm cursor-pointer"
            >
              {isLoading ? 'Updating Password...' : 'Save & Continue to Dashboard'}
            </button>
          </form>
        </div>
      )}
      {/* One-Time Unclaimed Admin Password Setup Modal */}
      {claimAdminUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <form onSubmit={handleClaimAdminPassword} className="studio-popover rounded-3xl p-8 max-w-md w-full text-slate-900 dark:text-slate-100">
            <div className="w-12 h-12 bg-blue-50 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center mb-4">
              <ShieldCheck size={22} />
            </div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mb-2 tracking-tight font-display">Set Administrator Password</h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs mb-6 leading-relaxed">
              The account <span className="font-mono font-bold text-slate-800 dark:text-slate-200">@{claimAdminUser}</span> does not have a password saved yet. Choose a password now to lock and sign in to this account.
            </p>

            {error && (
              <div className="mb-4 p-3 bg-red-50/90 dark:bg-red-950/50 border border-red-200/80 dark:border-red-800/50 text-red-600 dark:text-red-300 text-xs font-bold rounded-2xl flex items-center gap-2">
                <AlertCircle size={15} /> {error}
              </div>
            )}

            <div className="space-y-3.5 mb-6">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">New Password</label>
                <input
                  type="password"
                  value={claimPassword}
                  onChange={e => setClaimPassword(e.target.value)}
                  className="w-full studio-input rounded-xl p-3 text-sm font-medium"
                  placeholder="At least 6 characters"
                  autoFocus
                  required
                  minLength={6}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">Confirm Password</label>
                <input
                  type="password"
                  value={claimConfirmPassword}
                  onChange={e => setClaimConfirmPassword(e.target.value)}
                  className="w-full studio-input rounded-xl p-3 text-sm font-medium"
                  placeholder="Re-enter your password"
                  required
                  minLength={6}
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setClaimAdminUser(null);
                  setClaimPassword('');
                  setClaimConfirmPassword('');
                  setError('');
                }}
                className="px-4 py-3.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isLoading}
                className="studio-btn-primary flex-1 py-3.5 rounded-xl text-sm cursor-pointer disabled:opacity-60"
              >
                {isLoading ? 'Saving...' : 'Set Password & Sign In'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
