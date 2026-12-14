import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Alert, Button, Field } from '../components/ui';
import { errorText } from '../api/client';

export default function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await register(form.name, form.email, form.password);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <h1>
          Job <strong>Maxxxing</strong>
        </h1>
        <p className="muted">One profile. Every career portal. You stay in control of every submission.</p>
        <Alert tone="bad">{error}</Alert>
        {mode === 'register' && (
          <Field label="Full name" required>
            <input value={form.name} onChange={set('name')} autoComplete="name" required />
          </Field>
        )}
        <Field label="Email" required>
          <input type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
        </Field>
        <Field label="Password" required hint={mode === 'register' ? 'At least 10 characters, with letters and a number' : null}>
          <input type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
        </Field>
        <Button type="submit" busy={busy}>
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </Button>
        <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}
