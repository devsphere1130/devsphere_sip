import { useEffect, useId, useRef } from 'react';

export function Heading({ label, title, description, children }) {
  return <header className="portal-heading">
    <div>{label && <div className="portal-kicker">{label}</div>}<h1>{title}</h1>
      {description && <p>{description}</p>}</div>
    {children && <div className="portal-actions">{children}</div>}
  </header>;
}

export function Panel({ title, children, action }) {
  return <section className="portal-panel">
    {title && <div className="portal-panel-heading"><h2>{title}</h2>{action}</div>}
    {children}
  </section>;
}

export function Metrics({ items }) {
  return <div className="portal-metrics">{items.map(([label, value, note]) => (
    <div className="portal-metric" key={label}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>
  ))}</div>;
}

export function Table({ headings, rows, empty = 'No records found.', scrollLabel, keepHeadings = false }) {
  if (!rows.length && !keepHeadings) return <p className="portal-empty">{empty}</p>;
  return <div className="portal-table-wrap" role={scrollLabel ? 'region' : undefined}
    aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}><table>
    <thead><tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{rows.length ? rows.map(([key, cells]) => <tr key={key}>{cells.map((cell, index) => <td key={headings[index]}>{cell}</td>)}</tr>)
      : <tr><td className="portal-table-empty" colSpan={headings.length}>{empty}</td></tr>}</tbody>
  </table></div>;
}

export function Field({ label, children, ...props }) {
  return <label className="portal-field"><span>{label}</span>{children ?? <input {...props} />}</label>;
}

export function Select({ label, choices, ...props }) {
  return <Field label={label}><select {...props}>{choices.map(([value, name]) => (
    <option key={value} value={value}>{name}</option>
  ))}</select></Field>;
}

export function Badge({ children, tone = '' }) {
  return <span className={'portal-badge ' + tone}>{children}</span>;
}

export function AccountTypeBadge({ role }) {
  return <Badge tone={role === 'family' ? 'gold' : ''}>{role === 'family' ? 'Family' : 'Individual'}</Badge>;
}

export function ErrorText({ message }) {
  return message ? <p className="portal-error" role="alert">{message}</p> : null;
}

export function Modal({ title, onClose, children, wide = false }) {
  const id = useId();
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node.open) node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className={'portal-dialog' + (wide ? ' portal-dialog--wide' : '')} aria-labelledby={id} onCancel={(event) => {
    event.preventDefault();
    onClose?.();
  }}>
    <div className="portal-panel-heading"><h2 id={id}>{title}</h2><button type="button" onClick={onClose} disabled={!onClose} aria-label="Close">✕</button></div>
    {children}
  </dialog>;
}

export function Pager({ page, setPage, total, size }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages === 1) return null;
  return <div className="portal-actions portal-pager">
    <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
  </div>;
}

export function Bars({ title, rows, currency = true }) {
  const max = Math.max(1, ...rows.map(([, amount]) => amount));
  return <Panel title={title}>{rows.length ? <ul className="portal-bars">{rows.map(([label, amount, secondary], index) => (
    <li key={index}><span>{label}</span><strong>{currency ? moneyLabel(amount) : amount}</strong>
      <meter min={0} max={max} value={amount} aria-label={label} />
      {secondary && <small>{secondary}</small>}
    </li>
  ))}</ul> : <p className="portal-empty">No data to display.</p>}</Panel>;
}

const moneyLabel = (value) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
