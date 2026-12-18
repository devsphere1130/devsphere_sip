import './PageLoader.css';

// Placeholder shown while a page's data loads: a spinner with grey shapes where the cards and table will appear.
export default function PageLoader({ label = 'Loading…' }) {
  return <div className="page-loader" role="status">
    <p className="page-loader__label"><span className="page-loader__spinner" aria-hidden="true" />{label}</p>
    <div className="page-loader__shapes" aria-hidden="true">
      <div className="page-loader__cards">{[1, 2, 3, 4].map((card) => <div className="page-loader__card" key={card}><i /><b /></div>)}</div>
      <div className="page-loader__panel">{[1, 2, 3, 4, 5].map((row) => <i key={row} />)}</div>
    </div>
  </div>;
}
