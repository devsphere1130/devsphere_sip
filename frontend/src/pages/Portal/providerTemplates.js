// These layouts are backed by synthetic fixtures. Each is scoped by both a provider header and a document section.
export const PROVIDER_TEMPLATES = [
  {
    id: 'example-life-schedule', version: 1, kind: 'policy', providerField: 'insurer', providerName: 'Example Life Assurance Ltd',
    provider: /^Example Life Assurance (?:Ltd\.?|Limited)$/im, section: /^Protection contract schedule$/im,
    aliases: {
      'Contract code': 'Policy Number', 'Protection plan': 'Plan Name', 'Protection amount': 'Sum Assured',
      'Regular payment': 'Premium Amount', 'Payment cycle': 'Premium Frequency', 'Cover begins': 'Start Date',
      'Cover ends': 'Maturity Date',
    },
    required: ['number', 'cover', 'premium', 'frequency'],
  },
  {
    id: 'example-bank-deposits', version: 1, kind: 'investment', category: 'Fixed Deposit (FD)', providerField: 'institution', providerName: 'Example Cooperative Bank',
    provider: /^Example Cooperative Bank$/im, section: /^Term deposit register$/im,
    aliases: { 'Depository institution': 'Bank Name' },
    columns: {
      'Deposit ticket': 'FD Number', 'Booked principal': 'Principal Amount', 'Funding date': 'Deposit Date',
      'Redemption date': 'Maturity Date', 'Redemption proceeds': 'Maturity Amount',
    },
    required: ['reference', 'invested', 'investment_date', 'maturity_date'],
  },
  {
    id: 'example-savings-certificate', version: 1, kind: 'investment', category: 'National Savings Certificate (NSC)', providerField: 'institution', providerName: 'Example Savings Office',
    provider: /^Example Savings Office$/im, section: /^National Savings Certificate issue advice$/im,
    aliases: { 'Issue serial': 'Certificate Number', 'Issuing branch': 'Post Office',
      'Subscription date': 'Issue Date', 'Subscription paid': 'Purchase Amount' },
    required: ['reference', 'invested', 'investment_date'],
  },
];

export function templateLines(lines, kind, category) {
  const header = lines.filter((line) => line.page === 1).slice(0, 40).map((line) => line.text.trim()).join('\n');
  const matches = PROVIDER_TEMPLATES.filter((template) => template.kind === kind
    && (!template.category || category === template.category) && template.provider.test(header) && template.section.test(header));
  if (matches.length !== 1) return { template: null, lines };
  const [template] = matches;
  const aliases = Object.entries(template.aliases);
  return {
    template,
    lines: lines.map((line) => {
      const cells = line.text.split('\t');
      const tableHeader = template.columns && cells.filter((cell) => Object.hasOwn(template.columns, cell.trim())).length >= 3;
      const text = cells.map((cell) => {
        if (tableHeader && Object.hasOwn(template.columns, cell.trim())) return template.columns[cell.trim()];
        const [label, canonical] = aliases.find(([name]) => cell.trimStart().startsWith(name + ':')) ?? [];
        return label ? canonical + cell.trimStart().slice(label.length) : cell;
      }).join('\t');
      return text === line.text ? line : { ...line, text, original: line.text.trim() };
    }),
  };
}
