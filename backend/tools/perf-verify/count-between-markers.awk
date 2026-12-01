# Count logged statements between the markers query-count.ts emits.
/ZZMARKERZZ/ { if (cur != "") printf "%4d statements  %s\n", n, cur
               sub(/.*ZZMARKERZZ /, ""); sub(/'.*/, ""); cur = $0; n = 0; next }
              { if (cur != "") n++ }
END          { if (cur != "" && cur != "(end)") printf "%4d statements  %s\n", n, cur }
