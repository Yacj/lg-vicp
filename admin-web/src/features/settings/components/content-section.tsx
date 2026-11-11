import { Separator } from '@/components/ui/separator'

type ContentSectionProps = {
  title: string
  desc: string
  children: React.JSX.Element
}

export function ContentSection({ title, desc, children }: ContentSectionProps) {
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex-none'>
        <h2 className='text-base leading-6 font-semibold text-foreground'>
          {title}
        </h2>
        <p className='mt-1 text-sm leading-5 text-muted-foreground'>{desc}</p>
      </div>
      <Separator className='my-4 flex-none' />
      <div className='min-h-0 flex-1 overflow-y-auto pb-4'>
        <div className='max-w-2xl'>{children}</div>
      </div>
    </div>
  )
}
