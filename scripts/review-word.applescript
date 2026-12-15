on run argv
    set wordFile to POSIX file (item 1 of argv) as alias
    set pdfPath to item 2 of argv
    set copyName to item 3 of argv
    with timeout of 35 seconds
        tell application "Microsoft Word"
            open wordFile confirm conversions false read only true add to recent files false
            -- Word may return missing value from open. Resolve only the uniquely named copy.
            set reviewCopy to document copyName
            if not (exists reviewCopy) then error "Missing preview copy" number 1201
            try
                set print revisions of reviewCopy to true
                save as reviewCopy file name pdfPath file format format PDF add to recent files false
            on error reason number n
                try
                    close reviewCopy saving no
                end try
                error reason number n
            end try
            close reviewCopy saving no
        end tell
    end timeout
end run
