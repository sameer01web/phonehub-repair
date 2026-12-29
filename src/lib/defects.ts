export const WORKSHOP_DEFECT_LABELS = [
  "Display",
  "Touch",
  "Battery",
  "Camera",
  "Face ID",
  "Charging Port",
  "Speaker",
  "Earpiece",
  "Microphone",
  "Back Glass",
  "Housing / Body",
  "Motherboard / IC",
  "Network / Wi-Fi",
  "Software",
] as const;

export function parseDefectParts(text: string): {
  checkedLabels: string[];
  customParts: string[];
} {
  const tokens = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const labelSet = new Set<string>(WORKSHOP_DEFECT_LABELS);
  const checkedLabels: string[] = [];
  const customParts: string[] = [];
  for (const t of tokens) {
    if (labelSet.has(t)) {
      if (!checkedLabels.includes(t)) checkedLabels.push(t);
    } else {
      customParts.push(t);
    }
  }
  return { checkedLabels, customParts };
}
