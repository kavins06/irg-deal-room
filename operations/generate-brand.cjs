const {readFileSync,writeFileSync}=require('node:fs')
const {icons}=require('../opensource/node_modules/lucide-react')
const svg=readFileSync('brand/logo.svg','utf8').trim().replaceAll('#0E0F0D','currentColor').replace('<svg ','<svg class="irg-logo" width="90" height="37" ')
const paths={}
for(const name of new Set(('sun moon arrow-right arrow-left mail lock-keyhole shield-check clock log-out search file-text folder-open download eye chevron-left chevron-right minus plus maximize minimize panel-left x refresh-cw arrow-down-up circle-alert check expand users door-open folder folder-plus upload send arrow-down-to-line folder-input menu settings layout-dashboard bar-chart-3 user-plus chevrons-up-down chevron-down arrow-up-right building-2 link external-link calendar-days activity globe key-round pencil layers-3 circle-check circle-x lock panels-top-left arrow-up-down folders files filter shield ban user-round clock-3 monitor smartphone clipboard-copy copy calendar arrow-down arrow-up circle-help map-pin briefcase-business list-filter user-round-plus badge-check square-arrow-out-up-right panel-left-close panel-left-open dot file-up hard-drive file-check-2 search-x octagon-alert file folder-closed trash-2 bookmark bookmark-check keyboard book-open layout-grid list history rotate-cw zoom-in command star bell inbox grid-2x2 building factory circle-plus folder-kanban arrow-up-right trending-up trending-down pen-line file-stack chevrons-left sliders-horizontal user-round-check corner-down-left bell-ring gauge tag sun-moon circle-dot ellipsis clock-4 calendar-clock panel-top image pin table-2 rows-3 search-check move-right').split(' '))){
 const id=name.replace(/(^|-)(.)/g,(_,a,b)=>b.toUpperCase())
 const item=icons[id]
 if(!item){console.warn('missing',name);continue}
 paths[name]=item.render({},null).props.iconNode.map(([tag,{key,...attrs}])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')
}
writeFileSync('brand.mjs','// Generated from IRG Data & Power and Lucide. See brand/lucide-license.txt.\nexport const mark='+JSON.stringify(svg)+';\nexport const paths='+JSON.stringify(paths)+';\n')
