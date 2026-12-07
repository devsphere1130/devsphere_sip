import { useRef, useState } from 'react';
import { Badge, ErrorText, Field, Heading, Metrics, Modal, Pager, Panel, Select, Table } from './components.jsx';
import { Details } from './Portfolio.jsx';
import { options } from './data.js';
import { portalRequest } from './api.js';

function CategoryEditor({ kind, row, onClose, onSaved }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await portalRequest('categories/' + (row ? row.id + '/' : ''), {
        method: 'POST',
        data: { kind, name: form.get('name'), description: form.get('description'), active: form.get('status') === 'Active' },
      });
      onSaved();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  const label = kind === 'goal' ? 'Goal Category' : 'Investment Category';
  return <Modal title={(row ? 'Edit ' : 'Add ') + label} onClose={onClose}>
    <form className="portal-form" onSubmit={submit}>
      <Field label="Category Name" name="name" maxLength={70} defaultValue={row?.name || ''} readOnly={row?.system} required />
      <Field label="Description"><textarea name="description" rows={3} maxLength={250} defaultValue={row?.description || ''} /></Field>
      <Select label="Status" name="status" defaultValue={row?.active === false ? 'Inactive' : 'Active'} choices={options(['Active', 'Inactive'])} />
      <ErrorText message={error} />
      <div className="portal-actions"><button className="portal-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Category'}</button>
        <button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  </Modal>;
}

export function Masters({ categories, reload }) {
  const [kind, setKind] = useState('goal');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);
  const isGoal = kind === 'goal';
  const name = isGoal ? 'Goal Category' : 'Investment Category';
  const rows = categories.filter((row) => row.kind === kind);
  const filtered = rows.filter((row) => (status === 'All' || (status === 'Active') === row.active)
    && [row.name, row.description].some((value) => value.toLowerCase().includes(search.trim().toLowerCase())));
  const size = 6;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / size)));

  async function change(row, remove = false) {
    if ((remove || row.active) && !window.confirm((remove ? 'Delete ' : 'Deactivate ') + row.name + '?')) return;
    setError('');
    setNotice('');
    try {
      await portalRequest('categories/' + row.id + '/', {
        method: remove ? 'DELETE' : 'POST', data: remove ? undefined : { active: !row.active },
      });
      reload();
    } catch (failure) {
      setError(failure.message);
    }
  }

  async function backup(file) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (file) {
        if (file.size > 1024 * 1024) throw new Error('Choose a Masters backup up to 1 MB.');
        const data = JSON.parse(await file.text());
        if (!window.confirm('Merge these categories into the current Masters?')) return;
        await portalRequest('categories/backup/', { method: 'POST', data });
        setNotice('Masters imported. Active categories are available in the portal dropdowns.');
        reload();
      } else {
        const data = await portalRequest('categories/backup/');
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const download = document.createElement('a');
        download.href = url;
        download.download = 'MNS_Masters.json';
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function switchTab(next) {
    setKind(next);
    setSearch('');
    setStatus('All');
    setPage(1);
  }

  return <>
    <Heading title="Masters Management" description="Manage categories for financial goals and investments." />
    <Panel title="Category data sync" action={<div className="portal-actions">
      <button disabled={busy} onClick={() => backup()}>↓ Export Masters</button>
      <button disabled={busy} onClick={() => fileInput.current.click()}>↑ Import Masters</button>
      <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(event) => {
        const file = event.target.files[0];
        event.target.value = '';
        if (file) backup(file);
      }} /></div>}>
      <ErrorText message={error} />
      {notice && <p role="status">{notice}</p>}
      <div className="portal-actions" aria-label="Master type">
        <button className={isGoal ? 'portal-gold' : ''} aria-pressed={isGoal} onClick={() => switchTab('goal')}>◎ Goal Category Master</button>
        <button className={!isGoal ? 'portal-gold' : ''} aria-pressed={!isGoal} onClick={() => switchTab('investment')}>◈ Investment Category Master</button>
      </div>
      <Metrics items={[
        ['Total Categories', rows.length], ['Active Categories', rows.filter((row) => row.active).length],
        ['Inactive Categories', rows.filter((row) => !row.active).length], ['Categories in Use', rows.filter((row) => row.usage).length],
      ]} />
      <div className="portal-panel-heading"><div><h2>{name} Master</h2><p>Active categories appear in {isGoal ? 'Create Goal' : 'Add Investment and Upload Statement PDF'}.</p></div>
        <button className="portal-primary" onClick={() => setEditor({ row: null })}>＋ Add {name}</button></div>
      <div className="portal-actions">
        <Field label="Search categories" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select label="Filter by status" choices={options(['All', 'Active', 'Inactive'])} value={status}
          onChange={(event) => { setStatus(event.target.value); setPage(1); }} />
      </div>
      <Table headings={['Category', 'Description', 'Records using category', 'Status', 'Actions']}
        rows={filtered.slice((currentPage - 1) * size, currentPage * size).map((row) => [row.id, [
          row.name, row.description || '—', row.usage, <Badge tone={row.active ? 'green' : 'gold'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
          <div className="portal-actions"><button onClick={() => setView(row)}>View</button>
            <button onClick={() => setEditor({ row })}>Edit</button>
            <button onClick={() => change(row)}>{row.active ? 'Deactivate' : 'Activate'}</button>
            {!row.system && !row.usage && <button className="portal-danger" onClick={() => change(row, true)}>Delete</button>}</div>,
        ]])} empty="No categories match the filters." />
      <Pager page={currentPage} setPage={setPage} total={filtered.length} size={size}
        showSinglePage itemLabel="categories" />
    </Panel>
    {view && <Modal title={name + ' Details'} onClose={() => setView(null)}><div className="portal-form">
      <Details entries={[
        ['Name', view.name], ['Description', view.description], ['Status', view.active ? 'Active' : 'Inactive'], ['Records using category', view.usage],
      ]} />
      <button onClick={() => { setEditor({ row: view }); setView(null); }}>Edit</button>
    </div></Modal>}
    {editor && <CategoryEditor kind={kind} row={editor.row} onClose={() => setEditor(null)} onSaved={() => {
      setEditor(null); reload();
    }} />}
  </>;
}
