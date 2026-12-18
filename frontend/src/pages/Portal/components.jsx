import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Pencil, Trash2 } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

// View / Edit / Delete for one table row, as a single line of icon buttons. Each shows only when its handler is given.
export function RowActions({ name, onView, onEdit, onDelete }) {
  const actions = [['View', Eye, onView], ['Edit', Pencil, onEdit], ['Delete', Trash2, onDelete]];
  return <div className="portal-row-actions">
    {actions.map(([label, Icon, run]) => run && <button type="button" key={label} title={label}
      className={'portal-row-action portal-row-action--' + label.toLowerCase()}
      aria-label={name ? label + ' ' + name : label} onClick={run}><Icon size={16} aria-hidden="true" /></button>)}
  </div>;
}

export function Heading({ label, title, description, children }) {
  return <header className="portal-heading">
    <div>{label && <div className="portal-kicker">{label}</div>}<h1>{title}</h1>
      {description && <p>{description}</p>}</div>
    {children && <div className="portal-actions">{children}</div>}
  </header>;
}

export function Panel({ id, title, children, action }) {
  return <section id={id} className="portal-panel">
    {title && <div className="portal-panel-heading"><h2>{title}</h2>{action}</div>}
    {children}
  </section>;
}

// Green for a profit, red for a loss, neutral for zero or an unavailable figure.
export function changeTone(value) {
  const amount = value == null || value === '' ? NaN : Number(value);
  return amount > 0 ? 'portal-holding-gain' : amount < 0 ? 'portal-holding-loss' : undefined;
}

export function Signed({ value, children }) {
  return <span className={['portal-signed', changeTone(value)].filter(Boolean).join(' ')}>{children}</span>;
}

// A fourth item, `change`, is the signed number that colours the value as a profit or loss.
export function Metrics({ items }) {
  // tone: optional card colour, e.g. 'green'.
  return <div className="portal-metrics">{items.map(([label, value, note, change, tone]) => (
    <div className={'portal-metric' + (tone ? ' portal-metric--' + tone : '')} key={label}><span>{label}</span>
      <strong className={changeTone(change)}>{value}</strong>{note && <small>{note}</small>}</div>
  ))}</div>;
}

const tablePageSize = 10;

// onRowClick(key) makes a whole row open its record by mouse; buttons and links inside keep their own action, and a
// button in the row must still offer the same action for keyboard users.
export function Table({ headings, rows = [], empty = 'No records found.', scrollLabel, keepHeadings = false, onRowClick }) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / tablePageSize));
  const currentPage = Math.min(page, pages);
  const visibleRows = rows.length > tablePageSize
    ? rows.slice((currentPage - 1) * tablePageSize, currentPage * tablePageSize)
    : rows;
  useEffect(() => setPage(1), [rows.length]);
  if (!rows.length && !keepHeadings) return <p className="portal-empty">{empty}</p>;
  return <>
    <div className="portal-table-wrap" role={scrollLabel ? 'region' : undefined}
      aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}><table>
      <thead><tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
      <tbody>{visibleRows.length
        ? visibleRows.map(([key, cells]) => <tr key={key} className={onRowClick ? 'portal-row-link' : undefined}
          onClick={onRowClick ? (event) => {
            if (!event.target.closest('button, a, input, select, textarea, label')) onRowClick(key);
          } : undefined}>{cells.map((cell, index) => <td key={headings[index]} data-label={headings[index]}>{cell}</td>)}</tr>)
        : <tr><td className="portal-table-empty" colSpan={headings.length}>{empty}</td></tr>}
      </tbody>
    </table></div>
    {rows.length > tablePageSize && <Pager page={currentPage} setPage={setPage} total={rows.length} size={tablePageSize} itemLabel="rows" />}
  </>;
}

// Password box with a show/hide eye button; use it inside <Field label="…">.
export const PasswordInput = forwardRef(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false);
  return <span className="portal-password">
    <input ref={ref} {...props} type={visible ? 'text' : 'password'} />
    <button type="button" className="portal-password-toggle" onClick={() => setVisible((value) => !value)}
      aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} disabled={props.disabled}>
      {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
    </button>
  </span>;
});

export function Field({ label, children, ...props }) {
  return <label className="portal-field"><span>{label}</span>{children ?? <input {...props} />}</label>;
}

export function Select({ label, choices, ...props }) {
  return <Field label={label}><select {...props}>{choices.map(([value, name]) => (
    <option key={value} value={value}>{name}</option>
  ))}</select></Field>;
}

// A select that opens a rounded list like the client search dropdown. `choices` is [[value, label], ...] and
// onChange receives the chosen value.
export function DropdownSelect({ label, choices, value, onChange, disabled = false }) {
  const listId = useId();
  const root = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const current = choices.find(([item]) => String(item) === String(value));

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  function choose(item) {
    onChange(item);
    setOpen(false);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(Math.max(0, choices.findIndex(([item]) => String(item) === String(value))));
      } else {
        const last = choices.length - 1;
        setActive((index) => event.key === 'ArrowDown' ? Math.min(index + 1, last) : index <= 0 ? last : index - 1);
      }
    } else if ((event.key === 'Enter' || event.key === ' ') && open && active >= 0) {
      event.preventDefault();
      choose(choices[active][0]);
    }
  }

  // Not a <label>: a click on a list item would otherwise also click the trigger and reopen the list.
  return <div className="portal-field"><span>{label}</span><div className="portal-dropdown" ref={root}>
    <button type="button" className="portal-dropdown-trigger" role="combobox" aria-haspopup="listbox"
      aria-expanded={open} aria-controls={open ? listId : undefined} disabled={disabled}
      onClick={() => { setOpen(!open); setActive(-1); }} onKeyDown={onKeyDown}>
      <span>{current ? current[1] : ''}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div className="portal-account-filter-menu">
      <ul className="portal-account-results portal-account-dropdown" id={listId} role="listbox">
        {choices.map(([item, name], index) => <li key={item} className="portal-account-result" role="option"
          aria-selected={active === index}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}>{name}</li>)}
      </ul>
    </div>}
  </div></div>;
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

function isBackdropEvent({ currentTarget, target, clientX, clientY }) {
  if (target !== currentTarget) return false;
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return clientX < left || clientX >= right || clientY < top || clientY >= bottom;
}

export function Modal({ title, onClose, children, wide = false }) {
  const id = useId();
  const dialog = useRef(null);
  const backdropPressed = useRef(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node.open) node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className={'portal-dialog' + (wide ? ' portal-dialog--wide' : '')} aria-labelledby={id} onCancel={(event) => {
    event.preventDefault();
    onClose?.();
  }} onPointerDown={(event) => {
    backdropPressed.current = isBackdropEvent(event);
  }} onPointerCancel={() => {
    backdropPressed.current = false;
  }} onClick={(event) => {
    const pressedOutside = backdropPressed.current;
    backdropPressed.current = false;
    if (pressedOutside && isBackdropEvent(event)) onClose?.();
  }}>
    <div className="portal-panel-heading"><h2 id={id}>{title}</h2><button type="button" onClick={onClose} disabled={!onClose} aria-label="Close">✕</button></div>
    {children}
  </dialog>;
}

export function Pager({ page, setPage, total, size, showSinglePage = false, itemLabel }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages === 1 && !showSinglePage) return null;
  const first = total ? (page - 1) * size + 1 : 0;
  const last = Math.min(page * size, total);
  return <div className={'portal-actions portal-pager' + (itemLabel ? ' portal-pager--with-count' : '')}>
    {itemLabel && <span className="portal-pager-count">{total ? `Showing ${first}–${last} of ${total} ${itemLabel}` : `0 ${itemLabel}`}</span>}
    <div className="portal-actions portal-pager-controls">
      <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  </div>;
}

// `scaleMax` fixes the full-bar value (e.g. 100 for percentages); otherwise bars are relative to the largest row.
export function Bars({ title, rows, currency = true, scaleMax }) {
  const max = scaleMax ?? Math.max(1, ...rows.map(([, amount]) => amount));
  return <Panel title={title}>{rows.length ? <ul className="portal-bars">{rows.map(([label, amount, secondary], index) => (
    <li key={index}><span>{label}</span><strong>{currency ? moneyLabel(amount) : amount}</strong>
      <meter min={0} max={max} value={Math.min(amount, max)} aria-label={label} />
      {secondary && <small>{secondary}</small>}
    </li>
  ))}</ul> : <p className="portal-empty">No data to display.</p>}</Panel>;
}

// Navy-and-gold categorical order (validated for colour-blind separation). Never cycled: extra slices fold into "Other".
export const CHART_COLORS = ['#b8862b', '#2b5c99', '#8a5a17', '#4f86c6', '#d9a84e', '#a14a6e'];
const REMAINING_COLOR = '#ece3d0';

function sliceRows(rows) {
  const positive = rows.filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
  if (positive.length <= CHART_COLORS.length) return positive;
  const kept = positive.slice(0, CHART_COLORS.length - 1);
  return [...kept, ['Other', positive.slice(kept.length).reduce((sum, [, amount]) => sum + amount, 0)]];
}

// Part-of-whole chart. `progress` draws the first slice against a neutral "remaining" slice and shows its share in the centre.
// `remaining` = [label, amount] adds one neutral slice after the coloured ones (e.g. what is left of a target).
export function Donut({ title, rows, currency = true, progress, remaining, center, empty = 'No data to display.', note }) {
  const coloured = progress ? rows : sliceRows(rows);
  const slices = remaining && remaining[1] > 0 ? [...coloured, remaining] : coloured;
  const total = slices.reduce((sum, [, amount]) => sum + amount, 0);
  const format = (amount) => currency ? moneyLabel(amount) : amount.toLocaleString('en-IN');
  const colorAt = (index) => (progress && index > 0) || index >= coloured.length ? REMAINING_COLOR : CHART_COLORS[index];
  const share = (amount) => total ? Math.round(amount / total * 100) : 0;
  const data = slices.map(([name, value]) => ({ name, value }));
  return <Panel title={title}>{total > 0 ? <div className="portal-donut">
    <div className="portal-donut-chart">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" startAngle={90} endAngle={-270}
            stroke="#fff" strokeWidth={2} isAnimationActive={false}>
            {data.map(({ name }, index) => <Cell key={index + name} fill={colorAt(index)} />)}
          </Pie>
          <Tooltip formatter={(amount, name) => [format(amount) + ' · ' + share(amount) + '%', name]} />
        </PieChart>
      </ResponsiveContainer>
      {progress && <strong className="portal-donut-center">{progress.label ?? share(slices[0]?.[1] ?? 0) + '%'}</strong>}
      {!progress && center && <strong className="portal-donut-center">{center}</strong>}
    </div>
    <ul className="portal-donut-legend">{slices.map(([name, amount], index) => <li key={index + name}>
      <span className="portal-donut-dot" style={{ backgroundColor: colorAt(index) }} aria-hidden="true" />
      <span>{name}</span><strong>{format(amount)}</strong><small>{share(amount)}%</small>
    </li>)}
      {progress?.note && <li className="portal-donut-note"><small>{progress.note}</small></li>}
    </ul>
  </div> : <p className="portal-empty">{empty}</p>}
    {note && <p className="portal-muted">{note}</p>}
  </Panel>;
}

const moneyLabel = (value) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
