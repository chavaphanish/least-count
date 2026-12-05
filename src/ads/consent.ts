// Google Advertising Products' vendor ID in the IAB Global Vendor List.
const GOOGLE_VENDOR = 755

type TcData = {
  gdprApplies?: boolean
  cmpStatus?: string
  eventStatus?: string
  tcString?: string
  purpose?: { consents?: Record<number, boolean> }
  vendor?: { consents?: Record<number, boolean> }
}

export type TcfApi = (
  command: 'addEventListener',
  version: 2,
  callback: (data: TcData, success: boolean) => void,
) => void

export function hasAdConsent(data: TcData) {
  return data?.gdprApplies === true &&
    data.cmpStatus === 'loaded' &&
    (data.eventStatus === 'tcloaded' || data.eventStatus === 'useractioncomplete') &&
    !!data.tcString &&
    data.vendor?.consents?.[GOOGLE_VENDOR] === true &&
    [1, 3, 4].every(purpose => data.purpose?.consents?.[purpose] === true)
}
