import { fireEvent, screen, within } from '@testing-library/react';

// Interact with the actual visible combobox and portaled listbox.
export function openTestDropdown(trigger: HTMLElement) {
  fireEvent.click(trigger);
  return screen.getByRole('listbox');
}

export function chooseTestDropdown(trigger: HTMLElement, value: string) {
  const list = openTestDropdown(trigger);
  const option = within(list)
    .getAllByRole('option')
    .find((item) => item.getAttribute('data-value') === value);
  if (!option) throw new Error('Dropdown option not found: ' + value);
  fireEvent.click(option);
}
