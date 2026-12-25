import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  funCodeThemeTokens,
} from './index';

describe('ui tokens', () => {
  it('matches FUN CODE Astral Twilight & Workspace palette', () => {
    expect(funCodeThemeTokens.colors.canvas).toBe('#F6F4FC');
    expect(funCodeThemeTokens.colors.publicBg).toBe('#0E0A1F');
    expect(funCodeThemeTokens.colors.primary).toBe('#6D28D9');
    expect(funCodeThemeTokens.colors.lavender).toBe('#C4B5FD');
    expect(funCodeThemeTokens.colors.pink).toBe('#F0ABFC');
    expect(funCodeThemeTokens.colors.ink).toBe('#1A1333');
    expect(funCodeThemeTokens.fonts.mono).toBe('JetBrains Mono');
  });
});

describe('ui primitives', () => {
  it('renders Button with default type and accessible busy state', () => {
    const html = renderToStaticMarkup(
      createElement(Button, { isLoading: true, children: 'Save' }),
    );
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled');
  });

  it('renders Card and Badge with expected classes', () => {
    const cardHtml = renderToStaticMarkup(
      createElement(Card, { interactive: true, children: 'Content' }),
    );
    expect(cardHtml).toContain('bg-fc-card');
    expect(cardHtml).toContain('hover:shadow-fc-card-hover');

    const badgeHtml = renderToStaticMarkup(
      createElement(Badge, { variant: 'indigo', children: 'Pro' }),
    );
    expect(badgeHtml).toContain('bg-fc-primary-soft');
  });

  it('renders Avatar initials fallback and Input label/error association', () => {
    const avatarHtml = renderToStaticMarkup(
      createElement(Avatar, { name: 'Vandana Sharma', status: 'online' }),
    );
    expect(avatarHtml).toContain('VS');
    expect(avatarHtml).toContain('bg-fc-success');

    const inputHtml = renderToStaticMarkup(
      createElement(Input, {
        id: 'email-input',
        label: 'Email',
        error: 'Required field',
      }),
    );
    expect(inputHtml).toContain('for="email-input"');
    expect(inputHtml).toContain('aria-invalid="true"');
    expect(inputHtml).toContain('aria-describedby="email-input-error"');
  });

  it('renders PageHeader with semantic heading', () => {
    const headerHtml = renderToStaticMarkup(
      createElement(PageHeader, {
        title: 'Dashboard',
        description: 'Overview',
        eyebrow: 'Workspace',
      }),
    );
    expect(headerHtml).toContain('<h1');
    expect(headerHtml).toContain('Dashboard');
  });

  it('renders Select, Switch, Skeleton, EmptyState, Modal, and Tabs', () => {
    const selectHtml = renderToStaticMarkup(
      createElement(Select, {
        id: 'lang-select',
        label: 'Language',
        error: 'Required',
        options: [{ value: 'python', label: 'Python 3' }],
      }),
    );
    expect(selectHtml).toContain('for="lang-select"');
    expect(selectHtml).toContain('aria-invalid="true"');
    expect(selectHtml).toContain('Python 3');

    const switchHtml = renderToStaticMarkup(
      createElement(Switch, {
        checked: true,
        onCheckedChange: () => undefined,
        label: 'Public Profile',
      }),
    );
    expect(switchHtml).toContain('role="switch"');
    expect(switchHtml).toContain('aria-checked="true"');

    const skeletonHtml = renderToStaticMarkup(
      createElement(Skeleton, { className: 'h-4 w-24' }),
    );
    expect(skeletonHtml).toContain('aria-hidden="true"');

    const emptyHtml = renderToStaticMarkup(
      createElement(EmptyState, {
        title: 'No submissions yet',
        description: 'Run your code to see results.',
      }),
    );
    expect(emptyHtml).toContain('No submissions yet');

    const modalHtml = renderToStaticMarkup(
      createElement(Modal, {
        open: true,
        onClose: () => undefined,
        title: 'Confirm Action',
        children: 'Details',
      }),
    );
    expect(modalHtml).toContain('<dialog');
    expect(modalHtml).toContain('Confirm Action');

    const tabsHtml = renderToStaticMarkup(
      createElement(Tabs, {
        defaultValue: 'desc',
        children: [
          createElement(TabsList, {
            key: 'list',
            ariaLabel: 'Problem sections',
            children: [
              createElement(TabsTrigger, { key: 't1', value: 'desc', children: 'Description' }),
              createElement(TabsTrigger, { key: 't2', value: 'subs', children: 'Submissions' }),
            ],
          }),
          createElement(TabsContent, { key: 'c1', value: 'desc', children: 'Statement' }),
          createElement(TabsContent, { key: 'c2', value: 'subs', children: 'History' }),
        ],
      }),
    );
    expect(tabsHtml).toContain('role="tablist"');
    expect(tabsHtml).toContain('aria-selected="true"');
    expect(tabsHtml).toContain('Statement');
    expect(tabsHtml).not.toContain('History');
  });
});
