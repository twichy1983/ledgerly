import { ArrowLeftRight, BarChart3, CalendarClock, LayoutDashboard, PiggyBank, Settings as SettingsIcon, Tags, Upload } from 'lucide-react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import Buckets from './pages/Buckets';
import Categories from './pages/Categories';
import Dashboard from './pages/Dashboard';
import Import from './pages/Import';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import SpendingPlan from './pages/SpendingPlan';
import Transactions from './pages/Transactions';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { to: '/plan', label: 'Spending Plan', icon: CalendarClock },
  { to: '/categories', label: 'Spending Categories', icon: Tags },
  { to: '/buckets', label: 'Buckets', icon: PiggyBank },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
];

export default function App() {
  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <div className="brand-mark">$</div>
          Ledgerly
        </div>
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className="nav-link" title={label}>
            <Icon size={17} />
            <span className="label">{label}</span>
          </NavLink>
        ))}
        <div className="nav-spacer" />
        <NavLink to="/import" className="nav-link" title="Import">
          <Upload size={17} />
          <span className="label">Import CSV</span>
        </NavLink>
        <NavLink to="/settings" className="nav-link" title="Settings">
          <SettingsIcon size={17} />
          <span className="label">Accounts & Settings</span>
        </NavLink>
      </nav>
      <main className="main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/transactions" element={<Transactions />} />
          <Route path="/plan" element={<SpendingPlan />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/bills" element={<Navigate to="/plan" replace />} />
          <Route path="/buckets" element={<Buckets />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/import" element={<Import />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
