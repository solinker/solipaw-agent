'use client'

import { ErrorRecovery } from './_components/error-recovery'

export default function FrontendError({ retry }: { retry: () => void }) {
  return <ErrorRecovery kind="error" retry={retry} />
}
