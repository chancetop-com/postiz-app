// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import en from '@gitroom/react/translation/locales/en/translation.json';
import zh from '@gitroom/react/translation/locales/zh/translation.json';
import he from '@gitroom/react/translation/locales/he/translation.json';
import { FACEBOOK_PRESETS } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/facebook.dto';
import { getPresetBackground } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.background';

const { locale, pathname } = vi.hoisted(() => ({
  locale: { language: 'en' as 'en' | 'zh' | 'he' },
  pathname: { value: '/collaborations' },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.value,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ id: 'user-1', orgId: 'org-1', role: 'ADMIN', tier: 'PRO' }),
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    isGeneral: true,
    billingEnabled: true,
    commentAutomations: true,
  }),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => {
    const dicts = { en, zh, he } as const;
    const dict = dicts[locale.language] as Record<string, string>;
    return dict[key] ?? fallback ?? key;
  },
}));

import { TopMenu } from '@gitroom/frontend/components/layout/top.menu';
import { Title } from '@gitroom/frontend/components/layout/title';
import { MenuItem } from '@gitroom/frontend/components/new-layout/menu-item';
import { Select } from '@gitroom/react/form/select';

function hexLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function wcagContrast(hexA: string, hexB: string): number {
  const la = hexLuminance(hexA);
  const lb = hexLuminance(hexB);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

afterEach(() => {
  cleanup();
  locale.language = 'en';
  pathname.value = '/collaborations';
});

describe('Collaboration sidebar navigation label', () => {
  it.each([
    {
      language: 'en' as const,
      navLabel: 'Collabs',
      fullTitle: 'Collaboration invitations',
      calendarLabel: 'Calendar',
      billingLabel: 'Billing',
    },
    {
      language: 'zh' as const,
      navLabel: '协作邀请',
      fullTitle: '协作邀请',
      calendarLabel: '日历',
      billingLabel: '账单',
    },
    {
      language: 'he' as const,
      navLabel: 'שת״פ',
      fullTitle: 'הזמנות לשיתוף פעולה',
      calendarLabel: 'לוח שנה',
      billingLabel: 'חיוב',
    },
  ])(
    'shows compact sidebar label and full page title/tooltip in $language across both menus',
    ({ language, navLabel, fullTitle, calendarLabel, billingLabel }) => {
      locale.language = language;
      pathname.value = '/collaborations';

      render(
        <>
          <TopMenu />
          <Title />
        </>
      );

      const collabLink = screen.getByRole('link', { name: navLabel });
      expect(collabLink.getAttribute('href')).toBe('/collaborations');
      expect(collabLink.getAttribute('title')).toBe(fullTitle);
      expect(collabLink.textContent).toBe(navLabel);

      const calendarLink = screen.getByRole('link', { name: calendarLabel });
      expect(calendarLink.getAttribute('title')).toBe(calendarLabel);

      const billingLink = screen.getByRole('link', { name: billingLabel });
      expect(billingLink.getAttribute('title')).toBe(billingLabel);

      const heading = screen.getByRole('heading', { level: 1 });
      expect(heading.textContent).toBe(fullTitle);
    }
  );

  it('supports button mode in MenuItem with explicit, empty-string, and omitted title fallback', () => {
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    const onThird = vi.fn();

    render(
      <>
        <MenuItem
          label="Short"
          title="Full tooltip"
          icon={<span />}
          path="/first"
          onClick={onFirst}
        />
        <MenuItem
          label="EmptyTitle"
          title=""
          icon={<span />}
          path="/second"
          onClick={onSecond}
        />
        <MenuItem
          label="Fallback"
          icon={<span />}
          path="/third"
          onClick={onThird}
        />
      </>
    );

    const first = screen.getByRole('button', { name: 'Short' });
    expect(first.getAttribute('title')).toBe('Full tooltip');
    fireEvent.click(first);
    expect(onFirst).toHaveBeenCalledTimes(1);

    const second = screen.getByRole('button', { name: 'EmptyTitle' });
    expect(second.getAttribute('title')).toBe('EmptyTitle');
    fireEvent.click(second);
    expect(onSecond).toHaveBeenCalledTimes(1);

    const third = screen.getByRole('button', { name: 'Fallback' });
    expect(third.getAttribute('title')).toBe('Fallback');
    fireEvent.click(third);
    expect(onThird).toHaveBeenCalledTimes(1);
  });
});

describe('Select controls', () => {
  it('changes a single selection and keeps the dropdown indicator decorative', () => {
    const onChange = vi.fn();
    const { container } = render(
      <Select
        disableForm
        hideErrors
        label=""
        name="publishRange"
        size={1}
        defaultValue="all"
        onChange={onChange}
      >
        <option value="all">All dates</option>
        <option value="custom">Custom range</option>
      </Select>
    );

    const select = screen.getByDisplayValue('All dates') as HTMLSelectElement;
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
      'true'
    );

    fireEvent.change(select, { target: { value: 'custom' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select.value).toBe('custom');
  });

  it('applies the preset text color to the selection and its indicator', () => {
    const { container, rerender } = render(
      <Select
        disableForm
        hideErrors
        label=""
        name="preset"
        style={{ background: '#18191a', color: '#ffffff' }}
      >
        <option value="black">Solid black</option>
      </Select>
    );

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    const svg = container.querySelector('svg')!;
    expect(select.style.backgroundColor).toBe('rgb(24, 25, 26)');
    expect(select.style.color).toBe('rgb(255, 255, 255)');
    expect(svg.style.color).toBe('rgb(255, 255, 255)');
    // jsdom's cssstyle parser ignores linear-gradient() on style.background, so verify
    // the dark text/chevron contrast pairing chosen for yellow-trailing gradients.
    rerender(
      <Select
        disableForm
        hideErrors
        label=""
        name="preset"
        style={{
          background: 'linear-gradient(135deg, #ec4899, #f4c430)',
          color: '#1c1e21',
        }}
      >
        <option value="pink-yellow">Pink and yellow gradient</option>
      </Select>
    );

    expect(select.style.color).toBe('rgb(28, 30, 33)');
    expect(svg.style.color).toBe('rgb(28, 30, 33)');
  });

  it('guarantees >= 3.0 WCAG contrast across all Facebook presets and provides solid option backgroundColor', () => {
    expect(FACEBOOK_PRESETS.length).toBeGreaterThan(0);
    for (const preset of FACEBOOK_PRESETS) {
      const bg = getPresetBackground(preset.id);
      expect(bg).toBeDefined();
      expect(bg!.backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(
        wcagContrast(bg!.text, bg!.backgroundColor)
      ).toBeGreaterThanOrEqual(3.0);
      const stops = bg!.background.match(/#[0-9a-f]{6}/gi) || [];
      expect(stops.length).toBeGreaterThan(0);
      for (const stop of stops) {
        expect(wcagContrast(bg!.text, stop)).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it('omits the dropdown indicator for multiple and multi-row listboxes', () => {
    const { container: multipleContainer } = render(
      <Select disableForm hideErrors label="" name="multi" multiple>
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>
    );
    expect(screen.getByRole('listbox').hasAttribute('multiple')).toBe(true);
    expect(multipleContainer.querySelector('svg')).toBeNull();

    const { container: sizedContainer } = render(
      <Select disableForm hideErrors label="" name="sized" size={4}>
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>
    );
    expect(within(sizedContainer).getByRole('listbox')).toBeTruthy();
    expect(sizedContainer.querySelector('svg')).toBeNull();
  });

  it('uses the form value and displays the validation error on a disabled select', () => {
    const FormHarness = () => {
      const methods = useForm({ defaultValues: { role: 'ADMIN' } });
      return (
        <FormProvider {...methods}>
          <Select label="Role" name="role" disabled error="Role is required">
            <option value="USER">User</option>
            <option value="ADMIN">Admin</option>
          </Select>
        </FormProvider>
      );
    };

    render(<FormHarness />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('ADMIN');
    expect(select.disabled).toBe(true);
    expect(screen.getByText('Role is required')).toBeTruthy();
  });
});
