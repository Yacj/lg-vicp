import { QrCode } from 'lucide-react'
import qrUrl from '@/assets/gh_2eeef6fd4be0_344.jpg'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/** 顶栏小程序码：悬停或点击展开，供微信扫码进入。 */
export function MiniProgramEntry() {
  return (
    <Popover>
      <PopoverTrigger
        closeDelay={200}
        delay={200}
        openOnHover
        render={
          <Button
            aria-label='小程序码'
            className='rounded-full'
            size='icon'
            variant='ghost'
          />
        }
      >
        <QrCode aria-hidden='true' />
      </PopoverTrigger>
      <PopoverContent align='end' className='w-auto p-3' sideOffset={8}>
        <figure className='flex flex-col items-center gap-2'>
          <img
            alt='微信小程序码'
            className='size-44 rounded-md bg-white'
            height={344}
            src={qrUrl}
            width={344}
          />
          <figcaption className='text-sm leading-5 text-muted-foreground'>
            微信扫一扫，打开小程序
          </figcaption>
        </figure>
      </PopoverContent>
    </Popover>
  )
}
