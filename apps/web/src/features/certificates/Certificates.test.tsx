// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CertificateBuilderPage } from './CertificateBuilderPage';
import { PublicVerifyCertificatePage } from './PublicVerifyCertificatePage';

afterEach(() => {
  cleanup();
});

describe('CertificateBuilderPage', () => {
  it('renders 3-column studio, toggles elements, and saves template', () => {
    render(<CertificateBuilderPage />);

    expect(screen.getByText('Certificate Template Builder')).toBeTruthy();
    expect(screen.getByText('Elements')).toBeTruthy();
    expect(screen.getByText('Template Variables')).toBeTruthy();
    expect(screen.getByText('Certificate of Achievement')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Toggle Heading'));
    expect(screen.queryByText('Certificate of Achievement')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Save Template/i }));
    expect(
      screen.getByText(/Preview Only — Connect API to Save/i),
    ).toBeTruthy();
  });
});

describe('PublicVerifyCertificatePage', () => {
  it('renders pending state for PENDING certificate', () => {
    render(
      <PublicVerifyCertificatePage
        certificate={{
          certificateId: 'cert-pending',
          studentName: 'Adhiraj',
          collegeName: 'FUN CODE Institute',
          courseName: 'DSA Foundations',
          issuedAt: '2026-12-23T00:00:00Z',
          status: 'PENDING',
        }}
      />,
    );

    expect(screen.getByText('Issuance Pending')).toBeTruthy();
  });

  it('renders verified state for ACTIVE certificate', () => {
    render(
      <PublicVerifyCertificatePage
        certificate={{
          certificateId: 'cert-123',
          studentName: 'Adhiraj',
          collegeName: 'FUN CODE Institute',
          courseName: 'DSA Foundations',
          issuedAt: '2026-12-23T00:00:00Z',
          status: 'ACTIVE',
          downloadUrl: '/downloads/cert-123.pdf',
        }}
      />,
    );

    expect(screen.getByText('Certificate Verified')).toBeTruthy();
    expect(screen.getByText('Adhiraj')).toBeTruthy();
    expect(screen.getByText('Download PDF')).toBeTruthy();
  });

  it('renders red revoked warning banner for REVOKED certificate', () => {
    render(
      <PublicVerifyCertificatePage
        certificate={{
          certificateId: 'cert-999',
          studentName: 'Adhiraj',
          collegeName: 'FUN CODE Institute',
          courseName: 'DSA Foundations',
          issuedAt: '2026-12-23T00:00:00Z',
          status: 'REVOKED',
        }}
      />,
    );

    expect(screen.getByText('Certificate Revoked')).toBeTruthy();
    expect(screen.getByText(/has been revoked/i)).toBeTruthy();
  });
});
