const paths = {
  nova: <><path d="M12 2.75 13.9 9.8l7.35 2.2-7.35 2.2L12 21.25l-1.9-7.05L2.75 12l7.35-2.2L12 2.75Z" /><path d="m17 5 2-2m-2 16 2 2M5 5 3 3m2 16-2 2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  chat: <path d="M20.7 11.5a8.6 8.6 0 0 1-8.6 8.6 9 9 0 0 1-3.9-.9L4 20.3l1.1-4a8.6 8.6 0 1 1 15.6-4.8Z" />,
  tools: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.4" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.4" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.4" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.4" /></>,
  repo: <><path d="M5 19.5V5.7A2.7 2.7 0 0 1 7.7 3H19v15H7a2 2 0 1 0 0 4h12M9 7h6" /><path d="M19 18v4" /></>,
  branch: <><circle cx="6" cy="5" r="2" /><circle cx="18" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><path d="M6 7v10m12-10v1a5 5 0 0 1-5 5H6" /></>,
  file: <><path d="M13.5 3.5H6A1.5 1.5 0 0 0 4.5 5v14A1.5 1.5 0 0 0 6 20.5h12a1.5 1.5 0 0 0 1.5-1.5V9.5l-6-6Z" /><path d="M13.5 3.5v6h6M8 13h8m-8 4h6" /></>,
  send: <><path d="m21 3-6.5 18-4-7.5L3 9.5 21 3Z" /><path d="M10.5 13.5 21 3" /></>,
  menu: <><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M9 4.5v15M5.5 9h1m-1 4h1" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  down: <path d="m6 9 6 6 6-6" />,
  search: <><circle cx="10.8" cy="10.8" r="5.8" /><path d="m15 15 4.5 4.5" /></>,
  alert: <><path d="M10.3 4.6 3 17.2a1.9 1.9 0 0 0 1.7 2.8h14.6a1.9 1.9 0 0 0 1.7-2.8L13.7 4.6a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4m0 3.4h.01" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  retry: <><path d="M20 11a8 8 0 1 0-2.2 6.6M20 5v6h-6" /></>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2" /></>,
}

export default function Icon({ name, size = 20 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}
