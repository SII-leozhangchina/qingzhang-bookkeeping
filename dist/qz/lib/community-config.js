// Validate the subset the treasury API supports; never invent governance settings.
export function communityConfig(values) {
  const amount = value => /^\d+(?:\.\d{1,2})?$/.test(String(value)) && Number(value) <= 1e9 ? Number(value) : null;
  const one = amount(values.one), two = amount(values.two), dues = amount(values.dues), student = amount(values.student), opening = amount(values.opening);
  if (![one, two, dues, student, opening].every(value => value !== null) || one > two) return { error: 'amount' };
  const dueDay = Number(values.day);
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) return { error: 'day' };
  if (!/^[A-Z]{3}$/.test(values.currency)) return { error: 'currency' };
  const description = String(values.description || '').trim();
  if (description.length > 280) return { error: 'description' };
  return { settings: { currency: values.currency, description, rules: { anyOneUpTo: one, twoTreasurersUpTo: two }, dues: { amount: dues, studentAmount: student, dueDay }, openingBalance: opening, public: { enabled: Boolean(values.public) } } };
}
