import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

type Language = 'en' | 'hi'
const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void }>({ language: 'en', setLanguage: () => undefined })

const hindi: Record<string, string> = {
  'CRPF · COY LEAVE': 'सीआरपीएफ · कंपनी अवकाश', 'PERSONNEL SERVICES': 'कार्मिक सेवाएँ', 'CENTRAL RESERVE POLICE FORCE': 'केंद्रीय रिज़र्व पुलिस बल',
  'Leave services,': 'अवकाश सेवाएँ,', 'with clarity and care.': 'सरल और स्पष्ट तरीके से।', 'A simple service for personnel to apply for leave.': 'कार्मिकों के लिए अवकाश आवेदन की सरल सेवा।',
  'Leave application': 'अवकाश आवेदन', 'Apply for leave': 'अवकाश के लिए आवेदन करें', 'Enter your details and leave dates below. No account or password is needed.': 'नीचे अपना विवरण और अवकाश की तारीखें भरें। खाते या पासवर्ड की आवश्यकता नहीं है।',
  'Full name': 'पूरा नाम', 'Force Number': 'बल संख्या', 'Rank': 'पद', 'Platoon': 'प्लाटून', 'Contact number': 'संपर्क नंबर', 'Leave type': 'अवकाश का प्रकार',
  'Rail ticket details': 'रेल टिकट का विवरण', 'Enter the train and coach details for your journey.': 'यात्रा के लिए ट्रेन और कोच का विवरण भरें।', 'Add one or more train and route options for your journey.': 'यात्रा के लिए एक या अधिक ट्रेन और मार्ग विकल्प जोड़ें।', 'Outbound train options': 'जाने वाली ट्रेन के विकल्प', 'Return train options': 'वापसी ट्रेन के विकल्प', 'Add each train and route that could work.': 'उपयुक्त हर ट्रेन और मार्ग जोड़ें।', 'Train option': 'ट्रेन विकल्प', 'Add train option': 'ट्रेन विकल्प जोड़ें', 'Train number': 'ट्रेन नंबर', 'Train name': 'ट्रेन का नाम', 'Coach class': 'कोच श्रेणी', 'Choose coach': 'कोच चुनें', 'Ticket serial / PNR (if issued)': 'टिकट सीरियल / PNR (यदि जारी हुआ हो)', 'Return ticket required': 'वापसी टिकट चाहिए', 'Return journey': 'वापसी यात्रा', 'Return date': 'वापसी की तारीख', 'Return ticket serial / PNR (if issued)': 'वापसी टिकट सीरियल / PNR (यदि जारी हुआ हो)', 'First AC': 'प्रथम एसी', 'Second AC': 'द्वितीय एसी', 'Third AC': 'तृतीय एसी',
  'Choose separate date ranges across the year.': 'वर्ष में अलग-अलग तारीखों की अवधि चुनें।', 'days selected': 'दिन चुने गए', 'Add E/L dates': 'E/L की तारीखें जोड़ें', 'Add C/L dates': 'C/L की तारीखें जोड़ें', 'Each date period becomes a separate application. Command staff review each period separately.': 'हर तारीख अवधि का अलग आवेदन बनेगा। कमांड टीम हर अवधि की अलग समीक्षा करेगी।',
  'Start date': 'आरंभ तिथि', 'End date': 'समाप्ति तिथि', 'Reason (optional)': 'कारण (वैकल्पिक)', 'Government ticket required': 'सरकारी टिकट चाहिए', 'Ticket mode': 'टिकट का माध्यम', 'From': 'कहाँ से', 'To': 'कहाँ तक',
  'Choose leave type': 'अवकाश का प्रकार चुनें', 'Earned Leave': 'अर्जित अवकाश', 'Casual Leave': 'आकस्मिक अवकाश', 'E/L + C/L (first 5 days C/L)': 'अर्जित + आकस्मिक (पहले 5 दिन आकस्मिक)',
  'Restricted Holiday': 'प्रतिबंधित अवकाश', 'Medical / LKD': 'चिकित्सा / एलकेडी', 'Paternity / Special': 'पितृत्व / विशेष', 'Rail': 'रेल', 'Air': 'हवाई', 'Bus': 'बस',
  'Submit application': 'आवेदन जमा करें', 'Submitting…': 'जमा हो रहा है…', 'Application received': 'आवेदन प्राप्त हुआ', 'Your application reference is': 'आपके आवेदन का संदर्भ नंबर है',
  'Submit another application': 'एक और आवेदन जमा करें', 'Only an administrator can sign in here.': 'यहाँ केवल प्रशासक लॉग इन कर सकते हैं।', 'Administrator sign in': 'प्रशासक लॉग इन',
  'Admin sign in': 'प्रशासक लॉग इन', 'Sign in with your Force Number and password.': 'अपनी बल संख्या और पासवर्ड से लॉग इन करें।', 'Password': 'पासवर्ड', 'Sign in': 'लॉग इन करें', 'Continue with Google': 'Google से जारी रखें',
  'English': 'अंग्रेज़ी', 'हिंदी': 'हिंदी', 'Language': 'भाषा', 'Application submitted successfully.': 'आवेदन सफलतापूर्वक जमा हुआ।',
  'Mode of transport': 'यात्रा का माध्यम', 'Waiting for approval': 'स्वीकृति की प्रतीक्षा', 'Your application is with the command team. This screen will update when they make a decision.': 'आपका आवेदन कमांड टीम के पास है। निर्णय होने पर यह स्क्रीन अपडेट हो जाएगी।',
  'Application approved': 'आवेदन स्वीकृत', 'Your leave application has been approved by the command team.': 'कमांड टीम ने आपका अवकाश आवेदन स्वीकृत कर दिया है।', 'Application not approved': 'आवेदन स्वीकृत नहीं हुआ', 'The command team has reviewed your application.': 'कमांड टीम ने आपके आवेदन की समीक्षा की है।',
  'Message from command': 'कमांड का संदेश', 'Apply again': 'फिर से आवेदन करें', 'Check status': 'स्थिति जाँचें', 'Checking…': 'जाँच हो रही है…', 'Could not check your application status.': 'आवेदन की स्थिति जाँची नहीं जा सकी।', 'Application reference is invalid.': 'आवेदन संदर्भ अमान्य है।', 'Application not found. Check the reference on this device.': 'आवेदन नहीं मिला। इस डिवाइस पर संदर्भ जाँचें।',
  'Applications': 'आवेदन', 'ADMIN HOME': 'प्रशासक मुख्य पृष्ठ', 'LATEST ACTIVITY': 'हाल की गतिविधि', 'Recent applications': 'हाल के आवेदन', 'Waiting for review': 'समीक्षा की प्रतीक्षा', 'All applications': 'सभी आवेदन', 'Approved': 'स्वीकृत', 'Not approved': 'स्वीकृत नहीं', 'Active personnel': 'सक्रिय कार्मिक', 'View applications': 'आवेदन देखें', 'See all applications': 'सभी आवेदन देखें', 'Export all': 'सभी निर्यात करें', 'Approve leave': 'अवकाश स्वीकृत करें', 'All recorded applications': 'सभी दर्ज आवेदन', 'current personnel records': 'वर्तमान कार्मिक रिकॉर्ड', 'Dates are shown as submitted. All application years are included.': 'तारीखें आवेदन के अनुसार दिखाई गई हैं। सभी वर्षों के आवेदन शामिल हैं।', 'Submitted': 'जमा किया गया',
  'CONTACT NUMBER': 'संपर्क नंबर', 'SUBMITTED': 'जमा किया गया', 'GOVERNMENT TICKET': 'सरकारी टिकट', 'Not provided': 'नहीं दिया गया', 'Not requested': 'अनुरोध नहीं किया', 'Reason:': 'कारण:', 'Command message:': 'कमांड संदेश:', 'Couldn’t load administrator data': 'प्रशासक का डेटा लोड नहीं हुआ',
  'Earned Leave (E/L)': 'अर्जित अवकाश (E/L)', 'Casual Leave (C/L)': 'आकस्मिक अवकाश (C/L)', 'Earned Leave calendar (E/L)': 'अर्जित अवकाश कैलेंडर (E/L)', 'Casual Leave calendar (C/L)': 'आकस्मिक अवकाश कैलेंडर (C/L)', 'Choose the dates for your earned leave.': 'अपने अर्जित अवकाश की तारीखें चुनें।', 'Choose the dates for your casual leave.': 'अपने आकस्मिक अवकाश की तारीखें चुनें।', 'From date': 'आरंभ तिथि', 'To date': 'समाप्ति तिथि',
  'Overview': 'अवलोकन', 'Home': 'मुख्य पृष्ठ', 'Leave approvals': 'अवकाश अनुमोदन', 'Approvals': 'अनुमोदन', 'Requests': 'अनुरोध', 'Personnel': 'कार्मिक', 'People': 'कार्मिक', 'Audit log': 'ऑडिट लॉग', 'Audit': 'ऑडिट',
  'Refresh': 'रीफ़्रेश', 'Refreshing…': 'रीफ़्रेश हो रहा है…', 'Retry': 'फिर प्रयास करें', 'Retrying…': 'फिर प्रयास हो रहा है…', 'Full year': 'पूरा वर्ष', 'VIEW PERIOD': 'अवधि देखें', 'COMMAND · ADMINISTRATOR': 'कमांड · प्रशासक', 'COMMAND ADMIN': 'कमांड प्रशासक', 'Sign out': 'लॉग आउट',
  'COMMAND OVERVIEW': 'कमांड अवलोकन', 'Active strength': 'सक्रिय बल', 'Currently on leave': 'वर्तमान में अवकाश पर', 'Awaiting decision': 'निर्णय लंबित', 'Year-end quota met': 'वर्षांत अवकाश सीमा पूरी', 'Rank-wise present strength': 'पद के अनुसार उपलब्ध बल', 'Posted': 'तैनात', 'On leave': 'अवकाश पर', 'Present': 'उपलब्ध', 'Minimum': 'न्यूनतम', 'Check': 'जाँच',
  'Within limit': 'सीमा के भीतर', 'Below min': 'न्यूनतम से कम', 'STRENGTH CHECK': 'बल जाँच', 'MINIMUMS': 'न्यूनतम', 'QUOTA MILESTONES': 'अवकाश लक्ष्य', 'Year-end readiness': 'वर्षांत तैयारी', 'Early-year target': 'वर्ष के शुरुआती लक्ष्य', 'Year-end': 'वर्षांत', 'LEAVE SEAT OUTLOOK': 'अवकाश सीट स्थिति', '12-month Coy matrix': '12 माह की कंपनी स्थिति', 'Export applications': 'आवेदन निर्यात करें',
  'Sanction leave': 'अवकाश स्वीकृत करें', 'Reject': 'अस्वीकार करें', 'Edit': 'संपादित करें', 'Remove': 'हटाएँ', 'Disable': 'निष्क्रिय करें', 'Enable': 'सक्रिय करें', 'Save changes': 'बदलाव सहेजें', 'Cancel': 'रद्द करें', 'PERSONNEL DIRECTORY': 'कार्मिक सूची', 'Add personnel details': 'कार्मिक विवरण जोड़ें', 'Add personnel record': 'कार्मिक रिकॉर्ड जोड़ें', 'Bulk import CSV': 'CSV से कई रिकॉर्ड जोड़ें', 'Choose CSV': 'CSV चुनें', 'Find F/No, name, rank, platoon…': 'बल संख्या, नाम, पद या प्लाटून खोजें…',
  'Could not load Coy policy': 'कंपनी की अवकाश नीति लोड नहीं हुई', 'Portal setup required': 'पोर्टल सेटअप आवश्यक है', 'Some information is unavailable': 'कुछ जानकारी उपलब्ध नहीं है', 'No applications in this view': 'इस सूची में कोई आवेदन नहीं है', 'Inbox is clear': 'कोई नया अनुरोध नहीं है', 'No personnel match this search.': 'इस खोज से कोई कार्मिक नहीं मिला',
  'PERSONNEL · COMMAND': 'कार्मिक · कमांड', 'ADMINISTRATOR ACCESS': 'प्रशासक प्रवेश', 'Only accounts marked': 'केवल चिह्नित खाते', 'in Supabase can sign in here.': 'यहाँ लॉग इन कर सकते हैं।', 'Enter your F/No': 'अपनी बल संख्या दर्ज करें', 'Enter your password': 'अपना पासवर्ड दर्ज करें',
}

const originalText = new WeakMap<Text, { source: string; translated: string }>()
const originalAttrs = new WeakMap<Element, Map<string, { source: string; translated: string }>>()
function translate(language: Language) {
  if (!document.body) return
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = node as Text
    const parent = text.parentElement
    if (!parent || parent.closest('script,style,code,pre,svg,[data-no-translate]')) continue
    const current = text.nodeValue ?? ''
    const remembered = originalText.get(text)
    const source = remembered && remembered.translated === current ? remembered.source : current
    const trimmed = source.trim()
    const translated = language === 'hi' ? hindi[trimmed] : undefined
    const next = translated ? source.replace(trimmed, translated) : source
    originalText.set(text, { source, translated: next })
    if (current !== next) text.nodeValue = next
  }
  document.querySelectorAll<HTMLElement>('[placeholder],[aria-label],[title]').forEach((element) => {
    let attrs = originalAttrs.get(element)
    if (!attrs) { attrs = new Map(); originalAttrs.set(element, attrs) }
    for (const name of ['placeholder', 'aria-label', 'title']) {
      const current = element.getAttribute(name)
      const remembered = attrs.get(name)
      const value = remembered && remembered.translated === current ? remembered.source : current
      if (!value) continue
      const next = language === 'hi' ? (hindi[value] ?? value) : value
      attrs.set(name, { source: value, translated: next })
      if (current !== next) element.setAttribute(name, next)
    }
  })
  document.documentElement.lang = language
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('crpf-language') === 'hi' ? 'hi' : 'en')
  useEffect(() => {
    localStorage.setItem('crpf-language', language)
    translate(language)
    const observer = new MutationObserver(() => translate(language))
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [language])
  const value = useMemo(() => ({ language, setLanguage }), [language])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function LanguageToggle() {
  const { language, setLanguage } = useContext(LanguageContext)
  return <button className="language-toggle" type="button" onClick={() => setLanguage(language === 'en' ? 'hi' : 'en')} aria-label={language === 'en' ? 'हिंदी' : 'English'}>{language === 'en' ? 'हिंदी' : 'English'}</button>
}
