export type Preview = {
    url : string,
    visit_date : string,
    visit_kind : string,
    domain : string[],
    title : string,
    duration : number,
    author: string | string[]
    date: string,
    image : string | null
    neighbors? : string[]
}
