import { render, screen } from '@testing-library/react';
import { App } from '../src/App';

describe('App foundation', () => {
  it('renders the design-token-styled shell', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { name: /raw escape design system/i }),
    ).toBeInTheDocument();
  });
});

