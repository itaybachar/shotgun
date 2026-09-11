import { useState, type ChangeEvent } from 'react'
import type { CostSettings } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  apiKey: string
  onSaveKey: (key: string) => void
  dev: boolean
  onDev: (on: boolean) => void
  settings: CostSettings
  onSettings: (s: CostSettings) => void
  authFailed: boolean
}

export default function SettingsDialog({
  open,
  onClose,
  apiKey,
  onSaveKey,
  dev,
  onDev,
  settings,
  onSettings,
  authFailed,
}: Props) {
  const [keyDraft, setKeyDraft] = useState(apiKey)
  if (!open) return null

  const num =
    (field: keyof CostSettings) => (e: ChangeEvent<HTMLInputElement>) => {
      const v = parseFloat(e.target.value)
      if (!Number.isNaN(v) && v >= 0) onSettings({ ...settings, [field]: v })
    }

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Glovebox</h2>
        {/* section headings are weight, not letter-spaced mono eyebrows */}
        <p className="hint">
          {dev ? 'Keys, costs, and knobs.' : 'Costs and knobs.'} Everything stays in your
          browser. Cost & weighting changes apply the next time you plan.
        </p>

        {dev && (
        <div className="dialog-section">
          <h3>Route data</h3>
          <div className="field">
            <label>Google Maps API key</label>
            <input
              type="password"
              value={keyDraft}
              placeholder="Paste key for live routes & transit"
              onChange={(e) => setKeyDraft(e.target.value)}
            />
          </div>
          <p className="hint" style={{ marginTop: 8 }}>
            No key = demo mode with rough estimates. To go live, create a key in Google Cloud with
            the <b>Maps JavaScript API</b>, <b>Places API (New)</b>, <b>Routes API</b> and{' '}
            <b>Geocoding API</b> enabled — step-by-step guide in the README. Time zones and venue
            drop-off points come from the app's own server, which has its own key. Saving reloads
            the page.
          </p>
          {authFailed && (
            <p className="auth-error">
              Google rejected this key. Check that billing is on, the APIs are enabled, and key
              restrictions allow localhost.
            </p>
          )}
        </div>
        )}

        <div className="dialog-section">
          <h3>Whose time counts</h3>
          <div className="field">
            <label>
              1 minute of your drive = {settings.driverWeight.toFixed(1)} rider-minutes
            </label>
            <input
              type="range"
              min="1"
              max="4"
              step="0.5"
              value={settings.driverWeight}
              onChange={(e) =>
                onSettings({ ...settings, driverWeight: parseFloat(e.target.value) })
              }
            />
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            1.0 treats everyone's minutes equally; higher values protect the driver — a detour
            is only recommended when it saves riders a lot more time than it costs you.
          </p>
        </div>

        <div className="dialog-section">
          <h3>Gas & tolls split</h3>
          <div className="grid-3">
            <div className="field">
              <label>Car MPG</label>
              <input type="number" step="1" min="5" value={settings.mpg} onChange={num('mpg')} />
            </div>
            <div className="field">
              <label>Gas $/gallon</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={settings.gasPricePerGallon}
                onChange={num('gasPricePerGallon')}
              />
            </div>
            <div className="field">
              <label>Tolls $/direction</label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={settings.manualTollsUSD}
                onChange={num('manualTollsUSD')}
              />
            </div>
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            The tolls field is a fallback, used only when Google has no price for a route's
            tolls.
          </p>
        </div>

        <div className="dialog-section">
          <h3>Cab fare estimate</h3>
          <div className="grid-3">
            <div className="field">
              <label>Base $</label>
              <input type="number" step="0.5" min="0" value={settings.taxiBase} onChange={num('taxiBase')} />
            </div>
            <div className="field">
              <label>$/mile</label>
              <input type="number" step="0.1" min="0" value={settings.taxiPerMile} onChange={num('taxiPerMile')} />
            </div>
            <div className="field">
              <label>$/minute</label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={settings.taxiPerMinute}
                onChange={num('taxiPerMinute')}
              />
            </div>
          </div>
        </div>

        <div className="dialog-section">
          <h3>Loading time</h3>
          <div className="field" style={{ maxWidth: 220 }}>
            <label>Minutes per pickup stop</label>
            <input
              type="number"
              step="1"
              min="0"
              value={settings.pickupBufferMin}
              onChange={num('pickupBufferMin')}
            />
          </div>
        </div>

        {/* Local dev builds only — see devMode.ts. */}
        {import.meta.env.DEV && (
          <div className="dialog-section">
            <h3>Under the bonnet</h3>
            <label className="check-row">
              <input type="checkbox" checked={dev} onChange={(e) => onDev(e.target.checked)} />
              <span>Developer mode</span>
            </label>
            <p className="hint" style={{ marginTop: 8 }}>
              Shows the API key field, the sign-finish switch and the presets. Local builds
              only: a deployed build carries its own key.
            </p>
          </div>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
          {keyDraft !== apiKey && (
            <button type="button" className="btn-secondary" onClick={() => onSaveKey(keyDraft.trim())}>
              Save key & reload
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
