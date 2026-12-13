import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FileText, Lock, Mail, ShieldCheck, TrendingUp, Users } from 'lucide-react';
import logo from '../../assets/images/logo-small.png';
import InputField from '../../components/common/InputField.jsx';
import ForgotPasswordModal from './ForgotPasswordModal.jsx';
import { logout } from '../../services/authService.js';
import { portalLogin } from '../Portal/api.js';
import { ADMIN_PATH } from '../Portal/data.js';
import './LoginPage.css';

const FEATURES = [
  { icon: FileText, title: 'Mutual fund holdings', text: 'View holdings and compare statement NAV with the latest NAV' },
  { icon: TrendingUp, title: 'Investment goals', text: 'Track investments against your financial goals' },
  { icon: Users, title: 'Family portfolios', text: 'Review holdings and policies for each family member' },
];

export default function LoginPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ identifier: '', password: '', remember: false });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((f) => ({ ...f, [name]: type === 'checkbox' ? checked : value }));
    setErrors((er) => ({ ...er, [name]: undefined }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError('');
    const found = {
      ...(!form.identifier.trim() && { identifier: 'Enter your email or username.' }),
      ...(!form.password && { password: 'Enter your password.' }),
    };
    setErrors(found);
    if (Object.keys(found).length) return;

    setLoading(true);
    try {
      const account = await portalLogin({
        identifier: form.identifier, password: form.password,
      }, form.remember);
      if (account.role !== 'admin') logout();
      navigate(account.role === 'admin' ? ADMIN_PATH : '/portal/' + account.role, { replace: true });
    } catch (err) {
      setServerError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login">
      <section className="login__brand">
        <img src={logo} alt="Money Navigating Solutions" className="login__logo" />

        <div className="login__hero">
          <h1>Investment &amp; Insurance Portal</h1>
          <p>One secure workspace for mutual fund holdings, investments, insurance policies, and financial goals.</p>

          <ul className="login__features">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span className="login__feature-icon"><Icon size={18} /></span>
                <div>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <small>&copy; {new Date().getFullYear()} Money Navigating Solutions</small>
      </section>

      <section className="login__form-wrap">
        <form className="login__form" onSubmit={handleSubmit} noValidate>
          <span className="login__eyebrow">Secure sign in</span>
          <h2>Welcome back</h2>
          <p className="login__sub">Sign in with your account email or username and password.</p>

          {serverError && <div className="login__alert" role="alert">{serverError}</div>}

          <InputField
            id="identifier"
            name="identifier"
            type="text"
            label="Email or username"
            icon={Mail}
            placeholder="you@example.com or username"
            autoComplete="username"
            value={form.identifier}
            onChange={handleChange}
            error={errors.identifier}
          />

          <InputField
            id="password"
            name="password"
            type="password"
            label="Password"
            icon={Lock}
            placeholder="Your password"
            autoComplete="current-password"
            value={form.password}
            onChange={handleChange}
            error={errors.password}
            labelAside={form.identifier.includes('@') && <button type="button" className="login__forgot" onClick={() => setResetOpen(true)}>Administrator password reset</button>}
          />

          <label className="login__remember">
            <input type="checkbox" name="remember" checked={form.remember} onChange={handleChange} />
            Keep me signed in on this device
          </label>

          <button type="submit" className="login__submit" disabled={loading}>
            {loading ? 'Signing in…' : <>Sign in <ArrowRight size={16} /></>}
          </button>

          <p className="login__secure">
            <ShieldCheck size={16} />
            Access is limited to authorised workspace accounts.
          </p>
        </form>
      </section>

      {resetOpen && <ForgotPasswordModal email={form.identifier} onClose={() => setResetOpen(false)} />}
    </main>
  );
}
