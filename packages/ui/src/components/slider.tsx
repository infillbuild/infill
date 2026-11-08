import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { cn } from "@infill/ui/lib/utils";

function Slider({ className, defaultValue, value, min = 0, max = 100, "aria-label": ariaLabel, ...props }: SliderPrimitive.Root.Props) {
    // Infill: a single number is one thumb (upstream treats it as a range), and the label goes on the thumbs, where Base UI wants it.
    const current = value ?? defaultValue;
    const _values = Array.isArray(current) ? current : current !== undefined ? [current] : [min, max];

    return (
        <SliderPrimitive.Root
            className={cn("data-horizontal:w-full data-vertical:h-full", className)}
            data-slot="slider"
            defaultValue={defaultValue}
            value={value}
            min={min}
            max={max}
            thumbAlignment="edge"
            {...props}
        >
            {/* The site's slider: a hairline, a 3 px blue fill and a hollow square. The control is what takes the pointer, so the hairline stays easy to hit. */}
            <SliderPrimitive.Control className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-horizontal:h-5 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col">
                <SliderPrimitive.Track
                    data-slot="slider-track"
                    className="relative grow bg-foreground select-none data-horizontal:h-px data-horizontal:w-full data-vertical:h-full data-vertical:w-px"
                >
                    <SliderPrimitive.Indicator
                        data-slot="slider-range"
                        className="bg-brand select-none data-horizontal:-top-px data-horizontal:h-[3px]! data-vertical:w-[3px]!"
                    />
                </SliderPrimitive.Track>
                {Array.from({ length: _values.length }, (_, index) => (
                    <SliderPrimitive.Thumb
                        data-slot="slider-thumb"
                        key={index}
                        aria-label={ariaLabel}
                        className="block size-3 shrink-0 border border-foreground bg-background outline-offset-2 outline-brand transition-colors select-none after:absolute after:-inset-2 hover:border-brand disabled:pointer-events-none disabled:opacity-50 has-[:focus-visible]:outline-2 data-dragging:border-brand data-dragging:bg-brand"
                    />
                ))}
            </SliderPrimitive.Control>
        </SliderPrimitive.Root>
    );
}

export { Slider };
