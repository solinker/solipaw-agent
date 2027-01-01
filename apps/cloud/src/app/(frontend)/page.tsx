import { redirect } from 'next/navigation'
import { solipawWebsite } from '@solipaw/contracts/desktop-release'

export default function HomePage() {
  redirect(solipawWebsite)
}
