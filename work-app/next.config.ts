import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

initOpenNextCloudflareForDev()

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers(){
    return [{source:'/assistant/invoices/:path*',headers:[
      {key:'Cache-Control',value:'private, no-store, max-age=0'},
      {key:'Referrer-Policy',value:'no-referrer'},
      {key:'X-Robots-Tag',value:'noindex, nofollow, noarchive'},
      {key:'X-Frame-Options',value:'DENY'},
    ]},{source:'/api/invoice-assistant/google/:path*',headers:[
      {key:'Cache-Control',value:'private, no-store, max-age=0'},
      {key:'Referrer-Policy',value:'no-referrer'},
      {key:'X-Robots-Tag',value:'noindex, nofollow, noarchive'},
      {key:'X-Frame-Options',value:'DENY'},
    ]}]
  },
}

export default nextConfig

