'use client';

import { useRouter } from 'next/navigation';
import ContractSignPanel from '@/components/ContractSignPanel';

export default function PublicSign({ token, defaultName, signerLabel }) {
  const router = useRouter();
  return (
    <ContractSignPanel
      defaultName={defaultName}
      signerLabel={signerLabel}
      submit={async (payload) => {
        const res = await fetch(`/api/public/contracts/${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? 'บันทึกไม่สำเร็จ');
      }}
      onDone={() => router.refresh()}
    />
  );
}
