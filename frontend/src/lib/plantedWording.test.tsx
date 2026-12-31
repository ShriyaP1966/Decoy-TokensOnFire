import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlantedWording } from './plantedWording';

function text(ui: React.ReactElement) {
  const { container } = render(<p>{ui}</p>);
  return container.textContent;
}

describe('PlantedWording', () => {
  it('says a missing exclusion was left out, from true_value only', () => {
    expect(text(<PlantedWording planted={{ error_type: 'missing_exclusion', true_value: 'Experimental treatment', shown_value: 'Non-prescribed supplements' }} joiner="; " />)).toBe(
      'The AI left out "Experimental treatment".',
    );
    expect(text(<PlantedWording planted={{ error_type: 'missing_exclusion', true_value: 'Dental work', shown_value: 'x' }} joiner=" but " />)).toBe('The AI left out "Dental work".');
  });

  it.each(['swapped_digits', 'wrong_date', 'wrong_patient_detail'] as const)('keeps the swap wording for %s, with the joiner it is given', (error_type) => {
    expect(text(<PlantedWording planted={{ error_type, true_value: 'A', shown_value: 'B' }} joiner="; " />)).toBe('The bill says A; the AI wrote B.');
    expect(text(<PlantedWording planted={{ error_type, true_value: 'A', shown_value: 'B' }} joiner=" but " />)).toBe('The bill says A but the AI wrote B.');
  });

  it('bolds the values only when asked', () => {
    const planted = { error_type: 'missing_exclusion', true_value: 'Dental work', shown_value: 'x' } as const;
    const plain = render(<PlantedWording planted={planted} joiner="; " />);
    expect(plain.container.querySelector('strong')).toBeNull();
    const bold = render(<PlantedWording planted={planted} joiner="; " emphasise />);
    expect(bold.container.querySelector('strong')).toHaveTextContent('Dental work');
  });
});
